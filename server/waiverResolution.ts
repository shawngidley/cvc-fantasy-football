import { supabase, unwrap } from "./supabase";
import { remapBidsToCanonicalPlayers } from "./waiverDuplicates";
import { playerIdentityKey } from "../shared/playerIdentity";
import { computeFranchiseStandings, describeLossReason, getFaabBalance, MAX_ROSTER_SIZE, rankBidPeriodCandidates, resolveWaiverAssignments, selectFreeAgentCandidates, sortByWorstRecordFirst, type WaiverCandidateBid } from "./waiverRules";
import { computeNextResolutionTime, nextEasternWeekdayAt, sameEasternDayAt } from "./waiverResolutionTiming";
import { waiversClosedForSeason } from "../shared/waiverSeasonClose";
import { hasClearedWaiverHold } from "./waiverHold";

type PendingBid = { id: string; franchise_id: string; player_id: string; drop_player_id: string | null; amount: number; max_players_desired: number; priority: number; bid_group_id: string | null; confirmed_at: string | null; submitted_at: string | null };

async function loadIdentityRow(playerId: string) {
  const row = unwrap(await supabase.from("player").select("display_name, position, nfl_team").eq("id", playerId).maybeSingle());
  return { display_name: row?.display_name ?? "", position: row?.position ?? null, nfl_team: row?.nfl_team ?? null };
}

/** Identity keys of everyone on an active CVC roster this season. Two `player` rows can exist for
 * one real player or defense, so "already rostered" has to be decided by identity, not row id. */
export async function loadRosteredIdentityKeys(seasonId: string): Promise<Set<string>> {
  const rows = (unwrap(await supabase.from("roster_assignment").select("player:player_id(display_name, position, nfl_team)").eq("season_id", seasonId).is("released_at", null)) ?? []) as any[];
  const keys = new Set<string>();
  for (const row of rows) {
    const player = Array.isArray(row.player) ? row.player[0] : row.player;
    if (player?.display_name) keys.add(playerIdentityKey(player));
  }
  return keys;
}

/** Marks a claim lost and saves the plain language reason shown on My Bids. The
 * loss_reason column comes from migration 202610080001; if it has not been run yet the
 * reason is simply skipped, so a missing column can never block a waiver resolution. */
async function markBidLost(bidId: string, reason: string | null, resolvedAt: string) {
  const withReason = await supabase.from("faab_bid").update({ status: "lost", resolved_at: resolvedAt, loss_reason: reason }).eq("id", bidId).select("id").single();
  if (!withReason.error) return;
  unwrap(await supabase.from("faab_bid").update({ status: "lost", resolved_at: resolvedAt }).eq("id", bidId).select("id").single());
}

// Every ungrouped ("default pool") bid shares this one sentinel group -- matches the
// original pre-grouping behavior exactly: one shared cap, off the bid's own
// max_players_desired column.
const DEFAULT_GROUP_KEY = "__default__";

export type ImmediateFreeAgentAwardResult =
  | { outcome: "awarded"; playerName: string; franchiseName: string }
  | { outcome: "already_claimed" }
  | { outcome: "rejected"; reason: string };

/**
 * Awards a single confirmed free-period claim the instant it's confirmed, instead of
 * leaving it "pending" until the whole period closes and resolveOpenWaiverPeriod's
 * batch cascade runs (commissioner call, Sept 2026: free-agent claims should process
 * immediately, any time during the 9am-1pm ET Sunday window -- not all at once at
 * 1pm). Mirrors the slice of resolveOpenWaiverPeriod's per-player award logic that
 * matters for a single claim (roster/contract/transaction inserts, waiver-priority
 * rotation), but there's no cascade to run: the first eligible confirm simply wins the
 * player, and it's rostered immediately, so every later claim on the same player fails
 * the ordinary "already rostered" check (in submitFaabBid, and again here as a
 * belt-and-suspenders re-check right before award, to close the race where two owners
 * confirm within moments of each other).
 *
 * resolveOpenWaiverPeriod still runs at period close as a cleanup pass -- it now
 * typically finds nothing left to do for a free period (everything either got awarded
 * here already or was never confirmed, and unconfirmed claims are excluded from
 * selectFreeAgentCandidates), but it still marks the period "final" and opens the next
 * one.
 */
export async function awardFreeAgentClaimNow(bidId: string): Promise<ImmediateFreeAgentAwardResult> {
  const bid = unwrap(await supabase.from("faab_bid").select("id, franchise_id, player_id, drop_player_id, bid_group_id, waiver_period_id, status").eq("id", bidId).maybeSingle());
  if (!bid || bid.status !== "pending") return { outcome: "rejected", reason: "That claim is no longer pending." };

  const [periodResult, playerResult, franchiseResult, alreadyRosteredResult] = await Promise.all([
    supabase.from("waiver_period").select("id, season_id, label, closes_at, period_type, status").eq("id", bid.waiver_period_id).single(),
    supabase.from("player").select("id, display_name").eq("id", bid.player_id).single(),
    supabase.from("franchise").select("id, name").eq("id", bid.franchise_id).single(),
    supabase.from("roster_assignment").select("id").eq("player_id", bid.player_id).is("released_at", null).limit(1).maybeSingle(),
  ]);
  const period = unwrap(periodResult);
  const player = unwrap(playerResult);
  const franchise = unwrap(franchiseResult);
  if (!period || !player || !franchise) return { outcome: "rejected", reason: "Claim details could not be loaded." };

  const rosteredByIdentity = period ? (await loadRosteredIdentityKeys(period.season_id)).has(playerIdentityKey(await loadIdentityRow(bid.player_id))) : false;
  if (unwrap(alreadyRosteredResult) || rosteredByIdentity) {
    unwrap(await supabase.from("faab_bid").update({ status: "lost", resolved_at: new Date().toISOString() }).eq("id", bidId).select("id").single());
    return { outcome: "already_claimed" };
  }

  await ensureWaiverPriorityBootstrapped(period.season_id);

  // No "max players this period" pool cap here any more. That cap is a bid-period
  // tool ("win up to N from my pool of sealed bids") and it only ever made sense when
  // free claims were parked on Manage Bids, where the owner could raise it. Since
  // Nov 2026 a free-period pickup is awarded straight from the claim dialog
  // (submitFaabBid calls this directly), so the cap would have silently blocked every
  // pickup after the first with no way to lift it. The only hard limit on a free
  // pickup is the roster itself: 22 players, same ceiling the batch resolver uses.
  const activeRoster = unwrap(await supabase.from("roster_assignment").select("id, player_id").eq("season_id", period.season_id).eq("franchise_id", bid.franchise_id).is("released_at", null)) ?? [];
  const dropIsOnRoster = Boolean(bid.drop_player_id) && activeRoster.some(row => row.player_id === bid.drop_player_id);
  const rosterAfterAward = activeRoster.length + 1 - (dropIsOnRoster ? 1 : 0);
  if (rosterAfterAward > MAX_ROSTER_SIZE) {
    return { outcome: "rejected", reason: `Your roster is full (${activeRoster.length} of ${MAX_ROSTER_SIZE}). Cut a player first, then claim ${player.display_name}.` };
  }

  // No FAAB-budget check here, deliberately. This function is only ever reached for a
  // free period (confirmFaabBid, its sole caller, hard-rejects any other period_type),
  // and a free-period claim costs $0 FAAB -- see getFaabBalance's comment in
  // waiverRules.ts. The `balance < 1` guard that used to sit here was the same mistake
  // the batch resolver's `cost: periodType === "free" ? 1 : ...` was: it locked any
  // franchise that had spent its $30 down to $0 in real bid-cycle periods out of every
  // free-agent pickup for the rest of the season, rejecting each one with a budget
  // error for a budget the claim never draws from. Since this immediate-confirm path is
  // how free-period claims are actually awarded now, that guard was the one that would
  // really have bitten.

  const now = new Date().toISOString();
  const seasonYear = unwrap(await supabase.from("season").select("year").eq("id", period.season_id).single())?.year ?? new Date().getFullYear();

  // The roster insert goes FIRST, before the drop is released. The alreadyRostered
  // check above is a read, so it cannot by itself stop two owners who confirm within
  // the same moment -- only the partial unique index added in migration
  // 202609200001 (season_id, player_id) where released_at is null actually
  // serialises that, and it does so by failing this insert. Releasing the dropped
  // player first would mean a loser of that race gives up a player and gets nothing
  // back, so nothing destructive happens until the contended insert has succeeded.
  //
  // Locked until this free period closes rather than until "the next resolution" --
  // now that awards happen the moment they're confirmed instead of all at once at
  // close, "the next resolution" would otherwise mean nothing changed and a player
  // claimed at 9:05am could be cut and re-claimed by someone else at 9:06am.
  const rosterInsert = await supabase.from("roster_assignment").insert({ season_id: period.season_id, franchise_id: bid.franchise_id, player_id: bid.player_id, roster_state: "bench", acquired_via: "waiver_free", locked_until: period.closes_at }).select("id").single();
  if (rosterInsert.error) {
    // 23505 = unique_violation: someone else's confirm landed in the moments since the
    // read above. Same outcome as losing the pre-check, and no drop has happened yet.
    if (rosterInsert.error.code === "23505") {
      unwrap(await supabase.from("faab_bid").update({ status: "lost", resolved_at: now }).eq("id", bidId).select("id").single());
      return { outcome: "already_claimed" };
    }
    throw new Error(rosterInsert.error.message);
  }

  if (bid.drop_player_id) {
    unwrap(await supabase.from("roster_assignment").update({ roster_state: "released", released_at: now }).eq("season_id", period.season_id).eq("franchise_id", bid.franchise_id).eq("player_id", bid.drop_player_id).is("released_at", null).select("id"));
    unwrap(await supabase.from("player_contract").update({ contract_status: "released" }).eq("season_id", period.season_id).eq("franchise_id", bid.franchise_id).eq("player_id", bid.drop_player_id).select("id"));
  }

  unwrap(await supabase.from("player_contract").upsert({ season_id: period.season_id, franchise_id: bid.franchise_id, player_id: bid.player_id, salary: 1, expires_year: seasonYear, source_marker: "W", contract_status: "active" }, { onConflict: "season_id,franchise_id,player_id" }).select("id").single());
  unwrap(await supabase.from("faab_bid").update({ status: "won", resolved_at: now, confirmed_at: now }).eq("id", bidId).select("id").single());
  // No dollar figure in the summary text (commissioner call, Sept 2026) -- a
  // free-period claim is a $1 salary (see the player_contract upsert above) but costs
  // the owner nothing against their season FAAB budget (see getFaabBalance's comment in
  // waiverRules.ts), and showing either number next to "free agent period" read as a
  // charge to owners scanning the feed. The real $0 FAAB / $1 salary split is still
  // recorded in details below for anyone auditing -- it's just not in the sentence.
  unwrap(await supabase.from("transaction").insert({ season_id: period.season_id, franchise_id: bid.franchise_id, transaction_type: "waiver", status: "final", summary: `${franchise.name} claimed ${player.display_name} (free agent period).`, details: { faab_bid_id: bidId, player_id: bid.player_id, amount: 0, salary: 1 } }).select("id").single());

  // Move this franchise to the back of the waiver-priority line -- same rotation the
  // batch resolver did for every winner at once, just applied the instant each claim
  // wins instead.
  const franchises = unwrap(await supabase.from("franchise").select("id, waiver_priority").eq("is_active", true)) ?? [];
  const backOfLine = Math.max(0, ...franchises.map(row => row.waiver_priority ?? 0)) + 1;
  unwrap(await supabase.from("franchise").update({ waiver_priority: backOfLine }).eq("id", bid.franchise_id).select("id").single());

  return { outcome: "awarded", playerName: player.display_name, franchiseName: franchise.name };
}

// "amount" is what the win actually cost against the franchise's season FAAB budget
// (0 for a free-period claim -- see getFaabBalance's comment in waiverRules.ts);
// "salary" is what the player's contract carries (always $1 for a free-period claim,
// matching a real bid-period win's own amount otherwise). The two only diverge for
// free-period claims, which is exactly the distinction this type used to collapse
// into a single field.
export type WaiverAwardResult = { playerName: string; franchiseName: string; amount: number; salary: number; droppedPlayerName: string | null };
export type WaiverSkipResult = { playerName: string; franchiseName: string; reason: string };
export type WaiverResolutionSummary = {
  periodId: string;
  periodLabel: string;
  periodType: "bid" | "free";
  playersContested: number;
  awarded: WaiverAwardResult[];
  skipped: WaiverSkipResult[];
  nextPeriodLabel: string | null;
  /** Bids left pending because their player was cut less than 48 hours before this
   * resolution -- carried into the next bid period rather than awarded or lost. */
  carriedOver: number;
};

/** The type of the period that opens right after a period closing on `closesAt`.
 * Sunday's 9am close opens the free period (bid-exempt, flat $1, waiver-priority
 * ordered) immediately, but it only runs until 1pm ET the same day -- not through
 * Thursday. After that 1pm close, bidding is closed entirely until the next bid
 * period opens Tuesday 9am ET (a real gap, unlike every other transition, which
 * reopens immediately). Thursday's 9am close always reopens a normal bid period
 * immediately, running through Sunday. */
function nextPeriodType(previousPeriodType: "bid" | "free", closesAt: Date): "bid" | "free" {
  if (previousPeriodType === "free") return "bid"; // the free period always transitions to the next bid period
  return closesAt.getUTCDay() === 0 ? "free" : "bid"; // a bid period closing Sunday opens the free period; Thursday opens the next bid period
}

async function createNextWaiverPeriod(seasonId: string, previousClosesAt: Date, previousPeriodType: "bid" | "free"): Promise<string | null> {
  // The last period of the season closes and nothing follows it (see
  // shared/waiverSeasonClose). Checked against the close that just happened, not the
  // clock, so a late resolver run still ends the season at the same period.
  if (waiversClosedForSeason(previousClosesAt)) return null;
  const type = nextPeriodType(previousPeriodType, previousClosesAt);
  let opensAt: Date;
  let nextCloses: Date;
  if (previousPeriodType === "free") {
    // Free period just closed at 1pm Sunday ET -- next bid period doesn't open until
    // Tuesday 9am ET, a real gap with nothing open in between.
    opensAt = nextEasternWeekdayAt(previousClosesAt, 2, 9); // 2 = Tuesday
    nextCloses = computeNextResolutionTime(opensAt); // that week's Thursday 9am ET
  } else if (type === "free") {
    // Sunday 9am bid period just resolved -- free period opens immediately, same day,
    // closing at 1pm ET (not the next Thu/Sun 9am).
    opensAt = previousClosesAt;
    nextCloses = sameEasternDayAt(previousClosesAt, 13);
  } else {
    // Thursday 9am bid period just resolved -- next bid period opens immediately,
    // closing Sunday 9am ET.
    opensAt = previousClosesAt;
    nextCloses = computeNextResolutionTime(previousClosesAt);
  }
  const label = type === "free" ? "Free agent period (waiver priority, $1)" : (nextCloses.getUTCDay() === 4 ? "Thursday waiver period" : "Sunday waiver period");
  const created = unwrap(await supabase.from("waiver_period").insert({ season_id: seasonId, label, opens_at: opensAt.toISOString(), closes_at: nextCloses.toISOString(), status: "open", period_type: type }).select("id, label").single());
  // Carry any still-pending (held) bids forward into a newly opened BID period. After
  // a resolution the only pending faab_bids left in the season are ones held by the
  // 48-hour rule, so re-pointing every pending bid at the new period picks exactly
  // those up. Skipped for a free period -- FAAB bids never resolve in the free window,
  // so held bids wait on their old (finalized) period until the next bid period opens.
  if (created && type !== "free") {
    const seasonPeriodIds = (unwrap(await supabase.from("waiver_period").select("id").eq("season_id", seasonId)) ?? []).map(row => row.id).filter(id => id !== created.id);
    if (seasonPeriodIds.length) {
      unwrap(await supabase.from("faab_bid").update({ waiver_period_id: created.id }).eq("status", "pending").in("waiver_period_id", seasonPeriodIds).select("id"));
    }
  }
  return created?.label ?? null;
}

/** Ensures every active franchise has a waiver_priority before the free period is
 * resolved. Franchises that have never been assigned one (fresh season, or a franchise
 * that's simply never won a free-period claim yet) default to worst-record-first, the
 * standard "team with the worst record gets first crack at waivers" convention. */
async function ensureWaiverPriorityBootstrapped(seasonId: string): Promise<void> {
  const franchises = unwrap(await supabase.from("franchise").select("id, waiver_priority").eq("is_active", true)) ?? [];
  const unassigned = franchises.filter(row => row.waiver_priority == null).map(row => row.id);
  if (!unassigned.length) return;
  const standings = await computeFranchiseStandings(seasonId);
  const ordered = sortByWorstRecordFirst(unassigned, standings);
  const maxAssigned = Math.max(0, ...franchises.map(row => row.waiver_priority ?? 0));
  for (let index = 0; index < ordered.length; index++) {
    unwrap(await supabase.from("franchise").update({ waiver_priority: maxAssigned + index + 1 }).eq("id", ordered[index]).select("id").single());
  }
}

/** Finds the earliest still-open waiver_period whose closes_at has passed, resolves
 * every contested player in it, and opens the next period. Returns null if nothing is
 * currently due -- the cron calls this every 15 minutes; most calls simply find no
 * period past its close time yet, which is a fast no-op. */
export async function resolveOpenWaiverPeriod(): Promise<WaiverResolutionSummary | null> {
  const now = new Date();
  const period = unwrap(await supabase.from("waiver_period").select("id, label, season_id, closes_at, period_type").eq("status", "open").lte("closes_at", now.toISOString()).order("closes_at").limit(1).maybeSingle());
  if (!period) return null;

  const seasonId = period.season_id;
  const periodType = (period.period_type ?? "bid") as "bid" | "free";
  const rawPendingBids = (unwrap(await supabase.from("faab_bid").select("id, franchise_id, player_id, drop_player_id, amount, max_players_desired, priority, bid_group_id, confirmed_at, submitted_at").eq("waiver_period_id", period.id).eq("status", "pending")) ?? []) as PendingBid[];
  // Two player rows can exist for one real player or defense (e.g. Chiefs D/ST from the workbook
  // and from FantasyPros). Bids are grouped by player_id below, so without this a bid on each
  // duplicate would be uncontested and BOTH would win. Re-point duplicate bids at one row so they
  // compete, and retire bids on anyone already rostered under another row.
  const identityPlayerIds = Array.from(new Set(rawPendingBids.map(bid => bid.player_id)));
  const identityRows = identityPlayerIds.length ? (unwrap(await supabase.from("player").select("id, display_name, position, nfl_team, provider").in("id", identityPlayerIds)) ?? []) : [];
  const duplicateSafe = remapBidsToCanonicalPlayers(rawPendingBids, identityRows as any[], await loadRosteredIdentityKeys(seasonId));
  const allPendingBids = duplicateSafe.bids;
  for (const bid of duplicateSafe.alreadyRostered) await markBidLost(bid.id, "This player was already on a roster.", now.toISOString());

  // 48-hour waiver hold + already-rostered guard, applied before anything is
  // awarded. A player cut less than 48 hours before this resolution is HELD: on a
  // bid period their claim stays pending and is carried into the next bid period
  // (see createNextWaiverPeriod's sweep); on the Sunday free period it can't be
  // picked up at all, so it's retired (in practice a free-period claim only ever
  // reaches here unconfirmed -- a confirmed one is already awarded immediately by
  // awardFreeAgentClaimNow, which enforces this same hold at submit time instead).
  // A player already back on a roster (won elsewhere in the interim) can never be
  // won again, so those claims are retired too. Everything that survives is
  // genuinely eligible for this resolution.
  const involvedPlayerIdsForHold = Array.from(new Set(allPendingBids.map(bid => bid.player_id)));
  const droppedAtByPlayer = new Map<string, string>();
  const rosteredPlayerIds = new Set<string>();
  if (involvedPlayerIdsForHold.length) {
    const releasedRows = unwrap(await supabase.from("roster_assignment").select("player_id, released_at").eq("season_id", seasonId).in("player_id", involvedPlayerIdsForHold).not("released_at", "is", null)) ?? [];
    for (const row of releasedRows) {
      const current = droppedAtByPlayer.get(row.player_id);
      if (!current || new Date(row.released_at).getTime() > new Date(current).getTime()) droppedAtByPlayer.set(row.player_id, row.released_at);
    }
    const activeRows = unwrap(await supabase.from("roster_assignment").select("player_id").eq("season_id", seasonId).in("player_id", involvedPlayerIdsForHold).is("released_at", null)) ?? [];
    for (const row of activeRows) rosteredPlayerIds.add(row.player_id);
  }
  let carriedOverCount = 0;
  const pendingBids: PendingBid[] = [];
  for (const bid of allPendingBids) {
    if (rosteredPlayerIds.has(bid.player_id)) {
      await markBidLost(bid.id, "This player was already on a roster.", now.toISOString());
      continue;
    }
    if (!hasClearedWaiverHold(droppedAtByPlayer.get(bid.player_id) ?? null, now)) {
      if (periodType === "bid") { carriedOverCount += 1; continue; } // held: stays pending, carried forward
      await markBidLost(bid.id, "This player was cut less than 48 hours ago, so he was not eligible for the free pickup.", now.toISOString());
      continue;
    }
    pendingBids.push(bid);
  }

  if (periodType === "free" && pendingBids.length) await ensureWaiverPriorityBootstrapped(seasonId);

  const involvedPlayerIds = pendingBids.length ? Array.from(new Set(pendingBids.map(bid => bid.player_id))) : ["00000000-0000-0000-0000-000000000000"];
  const involvedGroupIds = Array.from(new Set(pendingBids.map(bid => bid.bid_group_id).filter((id): id is string => Boolean(id))));
  const [franchisesResult, playersResult, seasonResult, standings, groupsResult] = await Promise.all([
    supabase.from("franchise").select("id, name, waiver_priority").eq("is_active", true),
    supabase.from("player").select("id, display_name").in("id", involvedPlayerIds),
    supabase.from("season").select("year").eq("id", seasonId).single(),
    computeFranchiseStandings(seasonId),
    involvedGroupIds.length ? supabase.from("faab_bid_group").select("id, label, max_players_desired").in("id", involvedGroupIds) : Promise.resolve({ data: [], error: null }),
  ]);
  const franchiseRows = unwrap(franchisesResult) ?? [];
  const franchiseById = new Map(franchiseRows.map(row => [row.id, row]));
  const playerById = new Map((unwrap(playersResult) ?? []).map(row => [row.id, row]));
  const seasonYear = unwrap(seasonResult)?.year ?? new Date().getFullYear();
  const groupById = new Map((unwrap(groupsResult as { data: { id: string; label: string; max_players_desired: number }[] | null; error: { message: string } | null }) ?? []).map(row => [row.id, row]));
  // The default pool's max_players_desired is a per-franchise value the UI treats as
  // shared (the highest value among an owner's ungrouped pending bids -- see
  // setFaabBidGroupMaxPlayers), but it's still stored per individual bid row, so a bid
  // added -- or moved back into the pool -- after the owner last raised the pool's max
  // can carry a stale value. Recompute the true current pool max per franchise here so
  // resolution always matches what the UI shows, regardless of what's stored on any
  // one bid.
  const defaultPoolMaxByFranchise = new Map<string, number>();
  for (const bid of pendingBids) {
    if (bid.bid_group_id) continue;
    defaultPoolMaxByFranchise.set(bid.franchise_id, Math.max(defaultPoolMaxByFranchise.get(bid.franchise_id) ?? 1, bid.max_players_desired));
  }

  const byPlayer = new Map<string, PendingBid[]>();
  for (const bid of pendingBids) {
    const list = byPlayer.get(bid.player_id) ?? [];
    list.push(bid);
    byPlayer.set(bid.player_id, list);
  }

  // Deterministic display/commit order only -- the actual winner-per-player decision
  // below comes from resolveWaiverAssignments, not from this ordering.
  const orderedPlayers = Array.from(byPlayer.entries()).sort((a, b) => Math.max(...b[1].map((bid: PendingBid) => bid.amount)) - Math.max(...a[1].map((bid: PendingBid) => bid.amount)));

  const rosterCount = new Map<string, number>();
  const remainingBudget = new Map<string, number>();
  const priorityRotationOrder: string[] = []; // franchise ids, in the order they won a free-period claim this pass
  const nextResolutionAt = computeNextResolutionTime(period.closes_at ? new Date(period.closes_at) : now);
  const awarded: WaiverAwardResult[] = [];
  const skipped: WaiverSkipResult[] = [];

  async function getRosterCount(franchiseId: string): Promise<number> {
    const cached = rosterCount.get(franchiseId);
    if (cached !== undefined) return cached;
    const rows = unwrap(await supabase.from("roster_assignment").select("id").eq("season_id", seasonId).eq("franchise_id", franchiseId).is("released_at", null)) ?? [];
    rosterCount.set(franchiseId, rows.length);
    return rows.length;
  }

  async function getRemainingBudget(franchiseId: string): Promise<number> {
    const cached = remainingBudget.get(franchiseId);
    if (cached !== undefined) return cached;
    const balance = await getFaabBalance(franchiseId, seasonId);
    remainingBudget.set(franchiseId, balance);
    return balance;
  }

  // Rank every player's full candidate list (best to worst -- not just the top bid),
  // and give resolveWaiverAssignments each involved franchise's PRE-period roster/FAAB
  // baseline so it can decide, all at once, whose claims fit once each owner's own
  // priority order (not bid amount, not processing order) breaks any of their own
  // internal collisions -- with rejected claims cascading to the next candidate in
  // line for that specific player rather than going unclaimed.
  const waiverPriorityByFranchiseId = new Map(franchiseRows.map(row => [row.id, row.waiver_priority]));
  const rankedCandidatesByPlayer = new Map<string, WaiverCandidateBid[]>();
  for (const [playerId, bidsForPlayer] of Array.from(byPlayer.entries())) {
    const ranked = periodType === "free"
      ? selectFreeAgentCandidates(bidsForPlayer, waiverPriorityByFranchiseId).orderedCandidateFranchiseIds.map(franchiseId => bidsForPlayer.find(bid => bid.franchise_id === franchiseId)).filter((bid): bid is PendingBid => Boolean(bid))
      : rankBidPeriodCandidates<PendingBid>(bidsForPlayer, standings);
    // A claim in an owner-defined group shares that group's own max_players_desired
    // cap with every other claim in it; an ungrouped claim shares the one default-pool
    // cap (its own max_players_desired column), exactly like before any grouping
    // feature existed.
    rankedCandidatesByPlayer.set(playerId, ranked.map(bid => {
      const group = bid.bid_group_id ? groupById.get(bid.bid_group_id) : null;
      const maxPlayersDesired = group ? group.max_players_desired : (defaultPoolMaxByFranchise.get(bid.franchise_id) ?? bid.max_players_desired);
      return {
        id: bid.id,
        franchiseId: bid.franchise_id,
        // Free-period claims never cost FAAB (commissioner call, Sept 2026 -- see
        // getFaabBalance's comment in waiverRules.ts), so this MUST be 0, not 1: this
        // "cost" is what resolveWaiverAssignments below checks against and deducts from
        // each franchise's remaining budget, and a $1 figure here would incorrectly
        // reject (or budget-block) a free-period claim for any franchise that had
        // already spent down to $0 in real bid-cycle periods, even though a free-period
        // pickup should never be budget-constrained at all. The $1 the player actually
        // signs for is a roster/contract salary fact, applied separately below.
        cost: periodType === "free" ? 0 : bid.amount,
        priority: bid.priority,
        maxPlayersDesired,
        dropPlayerId: bid.drop_player_id,
        groupKey: bid.bid_group_id ?? DEFAULT_GROUP_KEY,
        submittedAt: bid.submitted_at,
      };
    }));
  }

  const involvedFranchiseIds = Array.from(new Set(pendingBids.map(bid => bid.franchise_id)));
  const capacityByFranchise = new Map<string, { rosterCount: number; budget: number }>();
  for (const franchiseId of involvedFranchiseIds) {
    capacityByFranchise.set(franchiseId, { rosterCount: await getRosterCount(franchiseId), budget: await getRemainingBudget(franchiseId) });
  }

  const { winnerByPlayer, rejectionReasonByBid } = resolveWaiverAssignments(rankedCandidatesByPlayer, capacityByFranchise, MAX_ROSTER_SIZE);

  // What each franchise actually won, per pool, so a claim skipped for a limit can say
  // which higher ranked players used that limit up.
  const wonNamesByPool = new Map<string, string[]>();
  for (const [wonPlayerId, wonBidId] of Array.from(winnerByPlayer.entries())) {
    const wonBid = byPlayer.get(wonPlayerId)?.find(candidate => candidate.id === wonBidId);
    if (!wonBid) continue;
    const poolKey = `${wonBid.franchise_id}|${wonBid.bid_group_id ?? DEFAULT_GROUP_KEY}`;
    wonNamesByPool.set(poolKey, [...(wonNamesByPool.get(poolKey) ?? []), playerById.get(wonPlayerId)?.display_name ?? "a player"]);
  }

  for (const [playerId, bidsForPlayer] of orderedPlayers) {
    const playerName = playerById.get(playerId)?.display_name ?? "Unknown player";
    const winnerId = winnerByPlayer.get(playerId);
    const winner = winnerId ? bidsForPlayer.find(bid => bid.id === winnerId) ?? null : null;

    for (const bid of bidsForPlayer) {
      if (winner && bid.id === winner.id) continue;
      const rejection = rejectionReasonByBid.get(bid.id);
      if (rejection) {
        const franchiseName = franchiseById.get(bid.franchise_id)?.name ?? "Unknown franchise";
        const reason = rejection.type === "max_players_desired"
          ? `Already won ${rejection.limit} player${rejection.limit === 1 ? "" : "s"}${bid.bid_group_id ? ` in their "${groupById.get(bid.bid_group_id)?.label ?? "custom"}" group` : ""} this period, at their stated max of ${rejection.limit}.`
          : rejection.type === "budget"
          ? `Would cost $${rejection.cost} but they have only $${rejection.remaining} left this season.`
          : `Awarding this player would exceed the ${rejection.cap}-player CVC roster limit.`;
        skipped.push({ playerName, franchiseName, reason });
      }
      const winnerFranchiseName = winner ? (franchiseById.get(winner.franchise_id)?.name ?? null) : null;
      const reasonText = describeLossReason({
        periodType,
        bidAmount: bid.amount,
        confirmed: bid.confirmed_at != null,
        rejection,
        groupLabel: bid.bid_group_id ? (groupById.get(bid.bid_group_id)?.label ?? null) : null,
        wonInSamePool: wonNamesByPool.get(`${bid.franchise_id}|${bid.bid_group_id ?? DEFAULT_GROUP_KEY}`) ?? [],
        winnerFranchiseName,
        winnerAmount: winner ? winner.amount : null,
      });
      await markBidLost(bid.id, reasonText, now.toISOString());
    }
    if (!winner) continue;

    const franchise = franchiseById.get(winner.franchise_id);
    // Commissioner call, Sept 2026: a free-period claim is a $1 salary but a $0 FAAB
    // add -- the $1 must not reduce the owner's season FAAB budget. These diverge only
    // for the free period; a real bid-cycle win costs its bid amount both ways.
    const salary = periodType === "free" ? 1 : winner.amount;
    const faabCost = periodType === "free" ? 0 : winner.amount;

    if (winner.drop_player_id) {
      unwrap(await supabase.from("roster_assignment").update({ roster_state: "released", released_at: now.toISOString() }).eq("season_id", seasonId).eq("franchise_id", winner.franchise_id).eq("player_id", winner.drop_player_id).is("released_at", null).select("id"));
      unwrap(await supabase.from("player_contract").update({ contract_status: "released" }).eq("season_id", seasonId).eq("franchise_id", winner.franchise_id).eq("player_id", winner.drop_player_id).select("id"));
    }

    unwrap(await supabase.from("roster_assignment").insert({ season_id: seasonId, franchise_id: winner.franchise_id, player_id: playerId, roster_state: "bench", acquired_via: periodType === "free" ? "waiver_free" : "waiver_bid", locked_until: nextResolutionAt.toISOString() }).select("id").single());
    unwrap(await supabase.from("player_contract").upsert({ season_id: seasonId, franchise_id: winner.franchise_id, player_id: playerId, salary, expires_year: seasonYear, source_marker: "W", contract_status: "active" }, { onConflict: "season_id,franchise_id,player_id" }).select("id").single());
    unwrap(await supabase.from("faab_bid").update({ status: "won", resolved_at: now.toISOString() }).eq("id", winner.id).select("id").single());
    // Free-period summaries carry no dollar figure, matching awardFreeAgentClaimNow's
    // own wording exactly (commissioner call, Sept 2026) -- just the claim and "(free
    // agent period)", no "(period.label)" either. A real bid-cycle win still states its
    // FAAB cost and the period's own label, since that's a figure owners actually paid.
    unwrap(await supabase.from("transaction").insert({ season_id: seasonId, franchise_id: winner.franchise_id, transaction_type: "waiver", status: "final", summary: periodType === "free" ? `${franchise?.name ?? "A CVC franchise"} claimed ${playerName} (free agent period).` : `${franchise?.name ?? "A CVC franchise"} won ${playerName} for $${faabCost} FAAB (${period.label}).`, details: { faab_bid_id: winner.id, player_id: playerId, amount: faabCost, salary } }).select("id").single());

    if (periodType === "free") priorityRotationOrder.push(winner.franchise_id);
    awarded.push({ playerName, franchiseName: franchise?.name ?? "Unknown franchise", amount: faabCost, salary, droppedPlayerName: winner.drop_player_id ? (playerById.get(winner.drop_player_id)?.display_name ?? null) : null });
  }

  // Free period only: move each winning franchise to the back of the waiver priority
  // line, in the order they won (so a franchise that won two claims this pass ends up
  // behind a franchise that won only one, matching standard "you used your turn"
  // waiver-priority rotation).
  if (priorityRotationOrder.length) {
    let backOfLine = Math.max(0, ...franchiseRows.map(row => row.waiver_priority ?? 0));
    const alreadyMoved = new Set<string>();
    for (const franchiseId of priorityRotationOrder) {
      if (alreadyMoved.has(franchiseId)) continue;
      alreadyMoved.add(franchiseId);
      backOfLine += 1;
      unwrap(await supabase.from("franchise").update({ waiver_priority: backOfLine }).eq("id", franchiseId).select("id").single());
    }
  }

  unwrap(await supabase.from("waiver_period").update({ status: "final" }).eq("id", period.id).select("id").single());
  const nextPeriodLabel = await createNextWaiverPeriod(seasonId, period.closes_at ? new Date(period.closes_at) : now, periodType);

  return { periodId: period.id, periodLabel: period.label, periodType, playersContested: byPlayer.size, awarded, skipped, nextPeriodLabel, carriedOver: carriedOverCount };
}
