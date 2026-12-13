// @ts-nocheck
import { trpc } from "@/lib/trpc";
import { useCvcOwnerAuth } from "@/hooks/useCvcOwnerAuth";
import { Link } from "wouter";
import { toast } from "sonner";
import { ArrowDownUp, ChevronDown, ChevronUp, DollarSign, Search, ShieldCheck, Star, Users, X } from "lucide-react";
import { useMemo, useState } from "react";
import { teamLogoUrl as scheduleTeamLogoUrl, shortenTeamName } from "@/lib/nflSchedule";
import { useConfirmDialog } from "@/hooks/useConfirmDialog";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

const POSITIONS = ["FLEX", "QB", "RB", "WR", "TE", "K", "DST"];
const FLEX_POSITIONS = new Set(["QB", "RB", "WR", "TE"]);
const badgeTone: Record<string, string> = { QB: "bg-violet-50 text-violet-700", RB: "bg-emerald-50 text-emerald-700", WR: "bg-sky-50 text-sky-700", TE: "bg-amber-50 text-amber-700", K: "bg-fuchsia-50 text-fuchsia-700", DST: "bg-slate-100 text-slate-700" };
const normalizeTeam = (team: string | null | undefined) => ({ kan: "kc", tam: "tb", arz: "ari", jax: "jac", was: "wsh" }[(team ?? "").toLowerCase()] ?? (team ?? "").toLowerCase());
const teamLogo = (team: string | null | undefined) => `https://a.espncdn.com/i/teamlogos/nfl/500/${normalizeTeam(team)}.png`;
const fmt = (value: number | null | undefined) => value === null || value === undefined ? "—" : Number.isInteger(value) ? String(value) : value.toFixed(1);

// Column labels/season-stat keys, matching what CVC's player_season_stat table actually
// carries (see attachSeasonStats in league.ts). Unlike WRC's model, CVC has no NFL
// schedule/bye-week/opponent or projections data source, so Age/Bye/Opp/Game/Proj are
// intentionally not included here -- that would need a separate subsystem, not just a
// UI change.
// "kickerPts" is a synthetic column (real NFL scoring value: FGM*3 + XPM*1, not CVC
// fantasy points -- computed inline, no direct database column) and "safety"/
// "takeaways" are placeholders: neither safeties nor fumble recoveries have a tracked
// column in player_season_stat yet, so they render as "—" until that's built.
type ColumnKey = "gp" | "fpts" | "fpg" | "passYds" | "passTD" | "passInt" | "rushAtt" | "rushYds" | "rushTD" | "targets" | "receptions" | "recYds" | "recTD" | "fgMade" | "xpMade" | "kickerPts" | "sacks" | "safety" | "takeaways" | "defTD";
const COLUMN_DEFS: Record<ColumnKey, { label: string; statKey: string }> = {
  gp: { label: "GP", statKey: "games_played" },
  fpts: { label: "FPTS", statKey: "fantasy_points" },
  fpg: { label: "FP/G", statKey: "fantasy_points_per_game" },
  passYds: { label: "PASS YDS", statKey: "pass_yds" },
  passTD: { label: "PASS TD", statKey: "pass_td" },
  passInt: { label: "INT", statKey: "pass_int" },
  rushAtt: { label: "ATT", statKey: "rush_att" },
  rushYds: { label: "RUSH YDS", statKey: "rush_yds" },
  rushTD: { label: "RUSH TD", statKey: "rush_td" },
  targets: { label: "TGT", statKey: "targets" },
  receptions: { label: "REC", statKey: "receptions" },
  recYds: { label: "REC YDS", statKey: "rec_yds" },
  recTD: { label: "REC TD", statKey: "rec_td" },
  fgMade: { label: "FGM", statKey: "fg_made" },
  xpMade: { label: "XPM", statKey: "xp_made" },
  kickerPts: { label: "PTS", statKey: "__kicker_pts" },
  sacks: { label: "SK", statKey: "sacks" },
  safety: { label: "SFT", statKey: "__unavailable" },
  takeaways: { label: "TA", statKey: "__unavailable" },
  defTD: { label: "TDDST", statKey: "def_td" },
};

// Fixed per-position-group columns (not user-toggleable) -- every offensive position
// (including FLEX, which mixes QB/RB/WR/TE) shares the same full offensive stat set;
// K and DST each get their own group-specific columns.
const OFFENSE_COLUMNS: ColumnKey[] = ["fpts", "fpg", "passYds", "passTD", "passInt", "rushAtt", "rushYds", "rushTD", "targets", "receptions", "recYds", "recTD", "gp"];
const KICKER_COLUMNS: ColumnKey[] = ["fpts", "fpg", "fgMade", "xpMade", "kickerPts", "gp"];
const DST_COLUMNS: ColumnKey[] = ["fpts", "fpg", "sacks", "safety", "takeaways", "defTD", "gp"];
function columnsForPosition(position: string): ColumnKey[] {
  if (position === "K") return KICKER_COLUMNS;
  if (position === "DST") return DST_COLUMNS;
  return OFFENSE_COLUMNS;
}
function cellValue(player: any, column: ColumnKey): number | null | undefined {
  if (column === "kickerPts") {
    const fg = player.seasonStats?.fg_made; const xp = player.seasonStats?.xp_made;
    if (fg == null && xp == null) return null;
    return (fg ?? 0) * 3 + (xp ?? 0) * 1;
  }
  return player.seasonStats?.[COLUMN_DEFS[column].statKey];
}

function PlayerCell({ player }: { player: any }) {
  return <div className="flex items-center gap-2.5">
    {player.nfl_team ? <img src={teamLogo(player.nfl_team)} alt="" className="h-7 w-7 shrink-0 rounded-full bg-slate-100 object-contain" onError={event => { event.currentTarget.style.visibility = "hidden"; }} /> : <span className="h-7 w-7 shrink-0 rounded-full bg-slate-100" />}
    <div className="min-w-0">
      <Link href={`/player/${player.id}`} className="block truncate text-sm font-semibold text-cvc-deep hover:text-cvc-accent">{player.position === "DST" ? shortenTeamName(player.display_name, player.nfl_team) : player.display_name}</Link>
      <div className="mt-0.5 flex items-center gap-1.5">
        <span className={`rounded px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-[.06em] ${badgeTone[player.position] ?? "bg-slate-100 text-slate-700"}`}>{player.position ?? "—"}</span>
        <span className="text-[11px] text-slate-500">{player.nfl_team ?? "FA"}</span>
      </div>
      {player.cutByFranchiseName ? <p className="mt-0.5 text-[9px] font-bold uppercase tracking-[.06em] text-amber-600">Matching rights: {player.cutByFranchiseName}</p> : null}
    </div>
  </div>;
}

export function CvcFreeAgents() {
  const { owner } = useCvcOwnerAuth();
  const utils = trpc.useUtils();
  const [tab, setTab] = useState<"free-agents" | "all-players" | "watchlist" | "manage-bids">("free-agents");
  const [position, setPosition] = useState("FLEX");
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<string>("fpts");
  const [direction, setDirection] = useState<"asc" | "desc">("desc");
  const [selectedPlayerId, setSelectedPlayerId] = useState("");
  const [amount, setAmount] = useState("1");
  const [matchingRightsOnly, setMatchingRightsOnly] = useState(false);
  const activeColumns = columnsForPosition(position);

  const overview = trpc.league.overview.useQuery();
  const currentSeasonYear = overview.data?.season?.year ?? new Date().getFullYear();
  const [selectedStatsYear, setSelectedStatsYear] = useState<number | null>(null);
  const effectiveStatsYear = selectedStatsYear ?? currentSeasonYear;

  const queryPosition = position === "FLEX" ? undefined : position;
  const freeAgentInput = useMemo(() => ({ search: search.trim() || undefined, position: queryPosition, limit: 1000, matchingRightsOnly: matchingRightsOnly || undefined, year: effectiveStatsYear }), [queryPosition, search, matchingRightsOnly, effectiveStatsYear]);
  const allPlayersInput = useMemo(() => ({ search: search.trim() || undefined, position: queryPosition, limit: 1000, year: effectiveStatsYear }), [queryPosition, search, effectiveStatsYear]);

  const freeAgentsPool = trpc.league.freeAgents.useQuery(freeAgentInput, { enabled: tab === "free-agents" });
  const allPlayersPool = trpc.league.allPlayers.useQuery(allPlayersInput, { enabled: tab === "all-players" });
  const watchlistPool = trpc.league.watchlistPlayers.useQuery({ year: effectiveStatsYear }, { enabled: tab === "watchlist" && Boolean(owner?.franchise) });
  const watchlist = trpc.league.watchlist.useQuery(undefined, { enabled: Boolean(owner?.franchise) });
  const toggleWatch = trpc.league.toggleWatchlistPlayer.useMutation({ onSuccess: () => { utils.league.watchlist.invalidate(); utils.league.watchlistPlayers.invalidate(); } });
  const watchedIds = useMemo(() => new Set((watchlist.data ?? []).map(row => row.player_id)), [watchlist.data]);

  const waiver = trpc.league.waiverStatus.useQuery();
  const isFreePeriod = waiver.data?.period?.period_type === "free";
  const waiversClosed = waiver.data?.closedForSeason === true;
  const faabBalance = trpc.league.myFaabBalance.useQuery(undefined, { enabled: Boolean(owner?.franchise) });
  const myBids = trpc.league.myFaabBids.useQuery(undefined, { enabled: Boolean(owner?.franchise) });
  const myGroups = trpc.league.myFaabBidGroups.useQuery(undefined, { enabled: Boolean(owner?.franchise) });
  // Owner-defined custom groups (faab_bid_group), not automatic -- a claim with no
  // bid_group_id sits in the shared default pool (null key here); everything else is
  // keyed by the group it's been moved into. See resolveOpenWaiverPeriod server-side
  // for how this maps to groupKey/maxPlayersDesired at resolution time.
  const pendingBidsByGroup = useMemo(() => {
    const map = new Map<string | null, any[]>();
    for (const bid of myBids.data ?? []) {
      if (bid.status !== "pending") continue;
      const key = bid.bid_group_id ?? null;
      const list = map.get(key) ?? [];
      list.push(bid);
      map.set(key, list);
    }
    // Same order the server resolves a tie in: rank, then bigger bid, then earlier submitted.
    for (const list of Array.from(map.values())) list.sort((a, b) => (a.priority ?? 1) - (b.priority ?? 1) || b.amount - a.amount || String(a.submitted_at ?? "").localeCompare(String(b.submitted_at ?? "")));
    return map;
  }, [myBids.data]);
  const invalidateBidsAndGroups = async () => { await Promise.all([utils.league.myFaabBids.invalidate(), utils.league.myFaabBidGroups.invalidate()]); };
  const submit = trpc.league.submitFaabBid.useMutation({ onSuccess: async data => {
    setSelectedPlayerId(""); setAmount("1");
    // A free-period pickup is awarded inside submitFaabBid itself now (no "Confirm
    // claim" step on Manage Bids), so the player is already on the roster: say so, and
    // refresh the pool so they drop out of Free Agents right away.
    if (data.awarded) toast.success(`${data.playerName} is on your roster.`);
    await Promise.all([utils.league.myFaabBids.invalidate(), utils.league.myFaabBalance.invalidate(), utils.league.activity.invalidate(), ...(data.awarded ? [utils.league.freeAgents.invalidate(), utils.league.allPlayers.invalidate(), utils.league.watchlistPlayers.invalidate()] : [])]);
  } });
  const confirmClaim = trpc.league.confirmFreeAgentClaim.useMutation({ onSuccess: async () => { await utils.league.myFaabBids.invalidate(); }, onError: error => toast.error(error.message) });
  const cancelClaim = trpc.league.cancelFaabBid.useMutation({ onSuccess: async () => { await Promise.all([utils.league.myFaabBids.invalidate(), utils.league.myFaabBalance.invalidate()]); }, onError: error => toast.error(error.message) });
  const setPriority = trpc.league.setFaabBidPriority.useMutation({ onSuccess: async () => { await utils.league.myFaabBids.invalidate(); }, onError: error => toast.error(error.message) });
  // Re-ranks a pool's pending claims after moving one up or down. Rewrites every rank to
  // 1, 2, 3 ... so claims that used to sit at the same rank (the old default) get a real order.
  const [movingClaim, setMovingClaim] = useState(false);
  const moveClaim = async (list: any[], index: number, delta: number) => {
    const target = index + delta;
    if (target < 0 || target >= list.length || movingClaim) return;
    const next = [...list];
    const [moved] = next.splice(index, 1);
    next.splice(target, 0, moved);
    setMovingClaim(true);
    try {
      for (let position = 0; position < next.length; position++) {
        if (next[position].priority !== position + 1) await setPriority.mutateAsync({ bidId: next[position].id, priority: position + 1 });
      }
    } finally {
      setMovingClaim(false);
    }
  };
  const setBidAmount = trpc.league.setFaabBidAmount.useMutation({ onSuccess: async () => { await utils.league.myFaabBids.invalidate(); }, onError: error => toast.error(error.message) });
  const setGroupMaxPlayers = trpc.league.setFaabBidGroupMaxPlayers.useMutation({ onSuccess: invalidateBidsAndGroups, onError: error => toast.error(error.message) });
  const createGroup = trpc.league.createFaabBidGroup.useMutation({ onError: error => toast.error(error.message) });
  const deleteGroup = trpc.league.deleteFaabBidGroup.useMutation({ onSuccess: invalidateBidsAndGroups, onError: error => toast.error(error.message) });
  const assignToGroup = trpc.league.assignFaabBidToGroup.useMutation({ onSuccess: invalidateBidsAndGroups, onError: error => toast.error(error.message) });

  const confirmDialog = useConfirmDialog();

  // In-app "create a new group" dialog state (replaces the old window.prompt flow,
  // which is silently suppressed in some browsers/installed-app modes). Opening it
  // remembers which claim to move once the group is created.
  const [newGroupBidId, setNewGroupBidId] = useState("");
  const [newGroupLabel, setNewGroupLabel] = useState("");
  const [newGroupMax, setNewGroupMax] = useState("1");
  const [newGroupError, setNewGroupError] = useState("");
  const createGroupAndAssign = (bidId: string) => { setNewGroupBidId(bidId); setNewGroupLabel(""); setNewGroupMax("1"); setNewGroupError(""); };
  const closeNewGroupDialog = () => { if (createGroup.isPending || assignToGroup.isPending) return; setNewGroupBidId(""); setNewGroupError(""); };
  const submitNewGroup = async () => {
    const label = newGroupLabel.trim();
    if (!label) { setNewGroupError("Enter a name for the group."); return; }
    const maxPlayers = Math.min(10, Math.max(1, Math.round(Number(newGroupMax)) || 1));
    setNewGroupError("");
    try {
      const group = await createGroup.mutateAsync({ label, maxPlayers });
      await assignToGroup.mutateAsync({ bidId: newGroupBidId, groupId: group.id });
      setNewGroupBidId("");
    } catch (err) {
      setNewGroupError(err?.message ?? "Something went wrong. Please try again.");
    }
  };

  const activePool = tab === "all-players" ? allPlayersPool : tab === "watchlist" ? watchlistPool : freeAgentsPool;
  const rawPlayers = activePool.data ?? [];
  const positionFiltered = position === "FLEX" ? rawPlayers.filter((player: any) => FLEX_POSITIONS.has(player.position)) : rawPlayers;

  const players = [...positionFiltered].sort((a: any, b: any) => {
    if (sort === "name") return a.display_name.localeCompare(b.display_name) * (direction === "asc" ? 1 : -1);
    if (sort === "position") return String(a.position ?? "").localeCompare(String(b.position ?? "")) * (direction === "asc" ? 1 : -1);
    if (sort === "team") return String(a.nfl_team ?? "").localeCompare(String(b.nfl_team ?? "")) * (direction === "asc" ? 1 : -1);
    const va = cellValue(a, sort as ColumnKey) ?? -Infinity;
    const vb = cellValue(b, sort as ColumnKey) ?? -Infinity;
    return (va - vb) * (direction === "asc" ? 1 : -1);
  });

  const toggleSort = (next: string) => { if (next === sort) setDirection(current => current === "asc" ? "desc" : "asc"); else { setSort(next); setDirection("asc"); } };
  const SortHeader = ({ field, label }: { field: string; label: string }) => <th className="whitespace-nowrap px-3 py-3 text-right cursor-pointer select-none hover:text-cvc-accent" onClick={() => toggleSort(field)}><span className="inline-flex items-center gap-1">{label}{sort === field ? <ArrowDownUp size={11} className={direction === "desc" ? "rotate-180" : ""} /> : null}</span></th>;

  const teamScheduleCache = trpc.league.teamScheduleCache.useQuery();
  const schedules = useMemo(() => {
    const map: Record<string, { byeWeek: number | null; nextOpponent: { opponent: string; atOrVs: string } | null; nextGameTime: string | null; nextGameDate: string | null }> = {};
    for (const row of teamScheduleCache.data ?? []) {
      map[row.nfl_team] = {
        byeWeek: row.bye_week,
        nextOpponent: row.next_opponent ? { opponent: row.next_opponent, atOrVs: row.next_opponent_is_home ? "vs" : "@" } : null,
        nextGameTime: row.next_game_time,
        nextGameDate: row.next_game_date,
      };
    }
    return map;
  }, [teamScheduleCache.data]);

  // Confirmed-broken approach, kept here only as the explanation for why it's gone:
  // this used to check schedules[team].nextGameDate/nextGameTime (the team's *next
  // upcoming* game, from the daily-synced "next game" cache) against now. That works
  // right up until the current week's game actually plays out and the daily sync
  // refreshes -- at which point "next game" advances to *next* week's game, which
  // hasn't kicked off yet, so this silently went back to reporting "not started" for a
  // team whose game had already happened (confirmed live: Thursday night games, by the
  // next day). The server now sends gameLocked directly per player (attachWaiverTiming
  // in league.ts), computed from that CVC week's actual schedule rather than guessed
  // from "what game is next" -- same rule submitFaabBid itself enforces, so the badge
  // and the real block can't disagree.

  // Matches WRC's formatGameTime exactly: "Sun 1:00p ET", day-of-week derived from the
  // game date since Tank01's schedule doesn't include it directly.
  function formatGameTimeWithDay(dateStr: string | null | undefined, time: string | null | undefined): string {
    if (!time) return "—";
    if (!dateStr || dateStr.length < 8) return time;
    const date = new Date(`${dateStr.slice(0, 4)}-${dateStr.slice(4, 6)}-${dateStr.slice(6, 8)}T12:00:00`);
    const dayNames = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    return `${dayNames[date.getDay()]} ${time} ET`;
  }

  // One plain sentence per pool saying how many claims can win, with a one tap fix when
  // there are more claims than the limit. Bid periods only: the free agent period awards
  // each confirmed claim immediately.
  const renderPoolNote = (count: number, max: number, raise?: () => void) => {
    if (count === 0 || isFreePeriod) return null;
    const over = count > max;
    return <p className={over ? "mt-2 rounded border border-amber-400/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-200" : "mt-2 text-xs text-cvc-muted"}>
      {over ? `You have ${count} claims here but can win only ${max}. If more than ${max} would win, your top ${max} ranked claims are kept and the rest are skipped.` : `You can win up to ${max} of these ${count} claim${count === 1 ? "" : "s"}.`}
      {over && raise ? <button type="button" onClick={raise} disabled={setGroupMaxPlayers.isPending} className="ml-2 rounded bg-amber-500 px-2 py-0.5 font-bold text-white hover:bg-amber-600">Raise limit to {Math.min(10, count)}</button> : null}
    </p>;
  };

  // Shared row renderer for a single pending (or resolved) claim, used inside both the
  // default-pool card and every custom-group card on Manage Bids -- identical to how
  // each claim already rendered before groups had their own cards, plus the new
  // "move to group" select.
  const renderClaimRow = (bid: any, index = 0, list: any[] = []) => {
    const period = Array.isArray(bid.period) ? bid.period[0] : bid.period;
    const isFreePeriodClaim = period?.period_type === "free";
    const needsConfirmation = bid.status === "pending" && isFreePeriodClaim && period?.status === "open" && !bid.confirmed_at;
    const isPending = bid.status === "pending";
    return <div key={bid.id} className="flex items-center justify-between gap-3 rounded bg-white/5 px-3 py-2 text-sm text-white">
      <span><b>{bid.player?.[0]?.display_name ?? bid.player?.display_name}</b> · ${bid.amount} · <span className="uppercase text-cvc-accent">{needsConfirmation ? "unconfirmed" : bid.status}</span></span>
      <span className="flex shrink-0 items-center gap-2">
        {isPending ? <select value={bid.bid_group_id ?? ""} disabled={assignToGroup.isPending || createGroup.isPending} onChange={event => { const value = event.target.value; if (value === "__new__") createGroupAndAssign(bid.id); else assignToGroup.mutate({ bidId: bid.id, groupId: value || null }); }} className="rounded border border-white/20 bg-black/20 px-2 py-1 text-[10px] uppercase tracking-[.04em] text-white"><option value="">Default pool</option>{(myGroups.data ?? []).map((group: any) => <option key={group.id} value={group.id}>{group.label}</option>)}<option value="__new__" style={{ color: "#e6a43b", backgroundColor: "#ffffff", fontWeight: 700 }}>+ Create new group</option></select> : null}
        {isPending && !isFreePeriodClaim ? <label className="flex items-center gap-1 text-[10px] uppercase tracking-[.06em] text-cvc-muted">$<input type="number" min={1} max={30} defaultValue={bid.amount} key={`${bid.id}-amount-${bid.amount}`} onBlur={event => { const next = Number(event.target.value); if (Number.isInteger(next) && next >= 1 && next <= 30 && next !== bid.amount) setBidAmount.mutate({ bidId: bid.id, amount: next }); }} className="w-14 rounded border border-white/20 bg-black/20 px-2 py-1 text-center text-xs text-white" /></label> : null}
        {isPending && !isFreePeriodClaim && list.length > 0 ? <span className="flex items-center gap-1"><span className="rounded bg-white/10 px-1.5 py-1 text-xs font-bold text-white" title="Rank in this group. If you would win more than your limit, #1 is kept first.">#{index + 1}</span><button type="button" aria-label="Move up in rank" disabled={index === 0 || movingClaim} onClick={() => moveClaim(list, index, -1)} className="rounded bg-white/10 p-1 text-white hover:bg-white/20 disabled:opacity-30"><ChevronUp size={12} /></button><button type="button" aria-label="Move down in rank" disabled={index >= list.length - 1 || movingClaim} onClick={() => moveClaim(list, index, 1)} className="rounded bg-white/10 p-1 text-white hover:bg-white/20 disabled:opacity-30"><ChevronDown size={12} /></button></span> : null}
        {needsConfirmation ? <button onClick={() => confirmClaim.mutate({ bidId: bid.id })} disabled={confirmClaim.isPending} className="rounded bg-amber-500 px-2.5 py-1 text-xs font-bold text-white hover:bg-amber-600">Confirm claim</button> : null}
        {isPending ? <button onClick={() => cancelClaim.mutate({ bidId: bid.id })} disabled={cancelClaim.isPending} className="rounded bg-white/10 px-2.5 py-1 text-xs font-bold text-white hover:bg-white/20">Cancel</button> : null}
      </span>
    </div>;
  };

  const selectedPlayer = players.find((player: any) => player.id === selectedPlayerId);

  const colSpan = 6 + activeColumns.length;
  const emptyLabel = tab === "watchlist" ? "No players on your watchlist yet — tap the star next to a player to add one." : matchingRightsOnly ? "No free agents currently carry a matching-rights tag." : "No players match this filter.";
  const isLoading = activePool.isLoading;
  const isError = activePool.error;

  return <div className="mx-auto max-w-[1440px]">
    <div className="mb-5 flex flex-wrap items-end justify-between gap-4">
      <div><div className="cvc-eyebrow"><Users size={14} /> Player pool</div><h1 className="mt-2 font-display text-5xl uppercase leading-none tracking-[0.04em] text-white sm:text-6xl">Free Agents & FAAB</h1><p className="mt-3 max-w-3xl text-sm text-cvc-muted">Search the synchronized CVC player pool, review player availability, and submit a protected FAAB claim when the waiver window is open.</p>{waiversClosed ? <p className="mt-2 inline-block rounded-full border border-red-400/50 bg-red-500/10 px-3 py-1 text-xs font-bold uppercase tracking-[.06em] text-red-300">Waiver wire closed for the season</p> : isFreePeriod ? <p className="mt-2 inline-block rounded-full border border-amber-400/50 bg-amber-400/10 px-3 py-1 text-xs font-bold uppercase tracking-[.06em] text-amber-300">Free agent period — $1 salary, $0 FAAB, awarded instantly</p> : null}</div>
      {owner?.franchise ? <div className="rounded-lg border border-cvc-accent/50 bg-cvc-accent/10 px-4 py-3 text-right"><p className="font-display text-[11px] uppercase tracking-[.1em] text-cvc-accent">FAAB balance</p><p className="mt-1 font-display text-2xl text-white">${faabBalance.data?.balance ?? "—"}</p></div> : <div className="rounded-lg border border-cvc-accent/35 bg-cvc-accent/10 px-4 py-3"><p className="font-display text-[11px] uppercase tracking-[.1em] text-cvc-accent">Waiver window</p><p className="mt-1 text-sm text-white">{waiver.data?.period ? `${waiver.data.period.label} open` : "No active period"}</p></div>}
    </div>

    <div className="mb-5 flex gap-1 overflow-x-auto border-b border-white/15">
      {[["free-agents", "Free Agents"], ["all-players", "All Players"], ["watchlist", "Watchlist"], ["manage-bids", "Manage Bids"]].map(([key, label]) => (
        (key === "watchlist" && !owner?.franchise) ? null :
        <button key={key} onClick={() => setTab(key as typeof tab)} className={tab === key ? "border-b-[3px] border-cvc-accent px-4 py-3 font-display text-sm uppercase tracking-[.08em] text-cvc-accent" : "border-b-[3px] border-transparent px-4 py-3 font-display text-sm uppercase tracking-[.08em] text-white/60 hover:text-white"}>{label}{key === "manage-bids" ? ` (${myBids.data?.filter(bid => bid.status === "pending").length ?? 0})` : key === "watchlist" ? ` (${watchlist.data?.length ?? 0})` : ""}</button>
      ))}
    </div>

    {tab === "manage-bids" ? (
      <div className="grid gap-5">
        <section className="rounded-xl border border-white/10 bg-cvc-deep/60 p-5">
          <div className="flex items-center gap-2 text-cvc-accent"><DollarSign size={16} /><p className="font-display text-lg uppercase">My claim status</p></div>
          <p className="mt-2 text-xs text-cvc-muted">Your claims sit in groups, and every group has a "Max to win" limit. If more of a group's claims would win than its limit, your highest ranked claims (#1 first) are kept and the rest are skipped. Use the arrows to set your order. Every claim starts in the default pool; create a group to give some claims their own limit.</p>
          <div className="mt-4 space-y-4">
            {owner?.franchise ? ((pendingBidsByGroup.size || myGroups.data?.length) ? <>
              {(() => {
                const defaultBids = pendingBidsByGroup.get(null) ?? [];
                const defaultMax = defaultBids.length ? Math.max(...defaultBids.map((bid: any) => bid.max_players_desired ?? 1)) : 1;
                return <div className="rounded-lg border border-white/10 bg-black/10 p-3">
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-sm text-white"><b>Default pool</b> · {defaultBids.length} pending claim{defaultBids.length === 1 ? "" : "s"}</span>
                    <label className="flex items-center gap-2 text-[10px] uppercase tracking-[.06em] text-cvc-muted">Max to win<select value={defaultMax} disabled={setGroupMaxPlayers.isPending} onChange={event => setGroupMaxPlayers.mutate({ groupId: null, maxPlayers: Number(event.target.value) })} className="rounded border border-white/20 bg-black/20 px-2 py-1 text-xs text-white">{Array.from({ length: 10 }, (_, index) => index + 1).map(value => <option key={value} value={value}>{value}</option>)}</select></label>
                  </div>
                  {renderPoolNote(defaultBids.length, defaultMax, () => setGroupMaxPlayers.mutate({ groupId: null, maxPlayers: Math.min(10, defaultBids.length) }))}
                  <div className="mt-2 space-y-2">{defaultBids.length ? defaultBids.map(renderClaimRow) : <p className="text-xs text-cvc-muted">No claims in the default pool.</p>}</div>
                </div>;
              })()}
              {(myGroups.data ?? []).map((group: any) => {
                const groupBids = pendingBidsByGroup.get(group.id) ?? [];
                return <div key={group.id} className="rounded-lg border border-white/10 bg-black/10 p-3">
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-sm text-white"><b>{group.label}</b> · {groupBids.length} pending claim{groupBids.length === 1 ? "" : "s"}</span>
                    <span className="flex items-center gap-2">
                      <label className="flex items-center gap-2 text-[10px] uppercase tracking-[.06em] text-cvc-muted">Max to win<select value={group.max_players_desired} disabled={setGroupMaxPlayers.isPending} onChange={event => setGroupMaxPlayers.mutate({ groupId: group.id, maxPlayers: Number(event.target.value) })} className="rounded border border-white/20 bg-black/20 px-2 py-1 text-xs text-white">{Array.from({ length: 10 }, (_, index) => index + 1).map(value => <option key={value} value={value}>{value}</option>)}</select></label>
                      <button onClick={() => confirmDialog.confirm({ title: `Delete "${group.label}"?`, description: "Its claims move back to the default pool.", confirmLabel: "Delete", destructive: true, onConfirm: () => deleteGroup.mutateAsync({ groupId: group.id }) })} disabled={deleteGroup.isPending} className="rounded bg-white/10 px-2.5 py-1 text-[10px] font-bold uppercase tracking-[.04em] text-white hover:bg-white/20">Delete</button>
                    </span>
                  </div>
                  {renderPoolNote(groupBids.length, group.max_players_desired ?? 1, () => setGroupMaxPlayers.mutate({ groupId: group.id, maxPlayers: Math.min(10, groupBids.length) }))}
                  <div className="mt-2 space-y-2">{groupBids.length ? groupBids.map(renderClaimRow) : <p className="text-xs text-cvc-muted">No claims in this group yet.</p>}</div>
                </div>;
              })}
            </> : <p className="text-sm text-cvc-muted">No pending CVC waiver claims this period.</p>) : <p className="text-sm text-cvc-muted">Sign in with an owner account to submit and review claims.</p>}
          </div>
        </section>
        {(() => {
          const resolved = (myBids.data ?? []).filter((bid: any) => bid.status === "won" || bid.status === "lost").slice(0, 12);
          if (!resolved.length) return null;
          return <section className="rounded-xl border border-white/10 bg-cvc-deep/60 p-5">
            <div className="flex items-center gap-2 text-cvc-accent"><DollarSign size={16} /><p className="font-display text-lg uppercase">Recent results</p></div>
            <div className="mt-3 space-y-2">{resolved.map((bid: any) => {
              const name = (Array.isArray(bid.player) ? bid.player[0] : bid.player)?.display_name ?? "Player";
              return <div key={bid.id} className="rounded bg-white/5 px-3 py-2 text-sm text-white">
                <div className="flex items-center justify-between gap-3"><span><b>{name}</b> · ${bid.amount}</span><span className={bid.status === "won" ? "text-xs font-bold uppercase text-emerald-300" : "text-xs font-bold uppercase text-red-300"}>{bid.status}</span></div>
                {bid.status === "lost" && bid.loss_reason ? <p className="mt-1 text-xs text-cvc-muted">{bid.loss_reason}</p> : null}
              </div>;
            })}</div>
          </section>;
        })()}
      </div>
    ) : (
      <section className="overflow-hidden rounded-xl bg-white shadow-xl">
        <div className="h-1.5 bg-cvc-accent" />
        <div className="flex flex-wrap items-center justify-between gap-3 bg-cvc-deep px-5 py-4 text-white"><div><p className="font-display text-2xl uppercase tracking-[.06em]">{tab === "watchlist" ? "Your watchlist" : tab === "all-players" ? "All players" : "Available players"}</p>{tab === "all-players" || tab === "watchlist" ? <p className="mt-1 text-xs text-white/65">{tab === "all-players" ? "Every CVC-tracked player, rostered or not." : "Players you're tracking for a future claim or trade."}</p> : null}</div><span className="text-xs font-bold uppercase tracking-[.1em] text-cvc-accent">{players.length} shown</span></div>

        <div className="border-b border-slate-200 bg-[#edf4ee] px-4 pt-3"><div className="flex w-max min-w-full gap-1">{POSITIONS.map(item => <button key={item} onClick={() => setPosition(item)} className={position === item ? "rounded-t-md bg-cvc-deep px-3 py-2 font-display text-sm uppercase text-white" : "rounded-t-md px-3 py-2 font-display text-sm uppercase text-cvc-deep/60 hover:bg-white"}>{item}</button>)}</div></div>
        <div className="flex flex-col gap-3 border-b border-slate-200 p-4 sm:flex-row sm:items-center">
          <label className="relative flex-1"><Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" /><input value={search} onChange={event => setSearch(event.target.value)} placeholder="Search player name" className="w-full rounded-md border border-slate-200 py-2.5 pl-9 pr-3 text-sm text-cvc-deep" /></label>
          <div className="flex flex-wrap gap-2">
            {tab === "free-agents" ? <button onClick={() => setMatchingRightsOnly(current => !current)} className={matchingRightsOnly ? "cvc-mini-button bg-cvc-deep text-white" : "cvc-mini-button"}><ShieldCheck size={13} /> Matching rights only</button> : null}
            <div className="flex overflow-hidden rounded-md border border-slate-200">{[0, 1, 2, 3].map(yearsBack => currentSeasonYear - yearsBack).map(year => <button key={year} onClick={() => setSelectedStatsYear(year)} className={`px-2.5 py-1.5 text-xs font-bold ${effectiveStatsYear === year ? "bg-cvc-deep text-white" : "bg-white text-cvc-deep hover:bg-slate-50"}`}>{year}</button>)}</div>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="min-w-[1000px] w-full text-left">
            <thead className="bg-[#edf4ee]"><tr className="font-display text-xs uppercase tracking-[.08em] text-cvc-deep">
              <th className="cursor-pointer select-none px-5 py-3 hover:text-cvc-accent" onClick={() => toggleSort("name")}><span className="inline-flex items-center gap-1">Player{sort === "name" ? <ArrowDownUp size={11} className={direction === "desc" ? "rotate-180" : ""} /> : null}</span></th>
              <th className="px-2 py-3 text-center">Bid</th>
              <th className="px-2 py-3 text-center"></th>
              <th className="whitespace-nowrap px-3 py-3 text-center">Bye</th>
              <th className="whitespace-nowrap px-3 py-3 text-center">Opp</th>
              <th className="whitespace-nowrap px-3 py-3 text-center">Game</th>
              {activeColumns.map(column => <SortHeader key={column} field={column} label={COLUMN_DEFS[column].label} />)}

            </tr></thead>
            <tbody>
              {isLoading ? <tr><td colSpan={colSpan} className="px-5 py-8 text-center text-sm text-slate-500">Loading CVC player pool…</td></tr>
                : isError ? <tr><td colSpan={colSpan} className="px-5 py-8 text-center text-sm text-red-700">{activePool.error.message}</td></tr>
                : players.length ? players.map((player: any) => <tr key={player.id} className="border-t border-slate-200 hover:bg-slate-50">
                    <td className="px-5 py-2.5"><PlayerCell player={player} /></td>
                    <td className="px-2 py-2.5 text-center">{player.rosteredByFranchiseName ? <span className="text-[10px] font-black uppercase tracking-[.04em] text-slate-500" title={player.rosteredByFranchiseName}>{player.rosteredByFranchiseAbbreviation ?? player.rosteredByFranchiseName.split(/\s+/).map((word: string) => word[0]).join("").slice(0, 3).toUpperCase()}</span> : player.gameLocked ? <span className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2.5 py-1.5 text-[10px] font-bold uppercase tracking-[.04em] text-slate-500" title="This player's game has started -- they can't be picked up until next week">Game started</span> : owner?.franchise && waiver.data?.period ? <button onClick={() => setSelectedPlayerId(player.id)} className="inline-flex items-center gap-1 rounded-md bg-amber-500 px-2.5 py-1.5 text-xs font-bold text-white hover:bg-amber-600"><DollarSign size={11} /> {isFreePeriod ? "Claim ($1)" : "Bid"}</button> : <span className="text-[10px] font-bold uppercase tracking-[.06em] text-slate-400" title={waiversClosed ? "The waiver wire is closed for the season" : undefined}>{owner ? (waiversClosed ? "Season closed" : "Closed") : "Sign in"}</span>}</td>
                    <td className="px-2 py-2.5 text-center">{owner?.franchise ? <button onClick={() => toggleWatch.mutate({ playerId: player.id })} className="text-slate-300 hover:text-amber-500" aria-label={watchedIds.has(player.id) ? "Remove from watchlist" : "Add to watchlist"}><Star size={15} fill={watchedIds.has(player.id) ? "currentColor" : "none"} className={watchedIds.has(player.id) ? "text-amber-500" : ""} /></button> : null}</td>
                    {(() => { const schedule = schedules[(player.nfl_team ?? "").toUpperCase()]; return <>
                      <td className="whitespace-nowrap px-3 py-2.5 text-center text-xs font-bold text-amber-700">{schedule?.byeWeek ?? "—"}</td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-center text-xs font-bold text-cvc-deep">{schedule?.nextOpponent ? <span className="inline-flex items-center gap-1"><img src={scheduleTeamLogoUrl(schedule.nextOpponent.opponent)} alt="" className="h-4 w-4 object-contain" />{schedule.nextOpponent.atOrVs} {schedule.nextOpponent.opponent}</span> : "—"}</td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-center text-xs text-slate-500">{formatGameTimeWithDay(schedule?.nextGameDate, schedule?.nextGameTime)}</td>
                    </>; })()}
                    {activeColumns.map(column => <td key={column} className="whitespace-nowrap px-3 py-2.5 text-right text-sm text-slate-600">{fmt(cellValue(player, column))}</td>)}
                  </tr>)
                : <tr><td colSpan={colSpan} className="px-5 py-8 text-center text-sm text-slate-500">{emptyLabel}</td></tr>}
            </tbody>
          </table>
        </div>
      </section>
    )}

    {selectedPlayerId ? <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4" onClick={() => setSelectedPlayerId("")}>
      <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-xl border border-cvc-accent/40 bg-cvc-deep p-5 shadow-2xl" onClick={event => event.stopPropagation()}>
        <div className="flex items-start justify-between gap-3"><div className="flex items-center gap-2 text-cvc-accent"><DollarSign size={18} /><p className="font-display text-xl uppercase text-white">{isFreePeriod ? `Claim ${selectedPlayer?.display_name ?? ""}?` : `FAAB bid — ${selectedPlayer?.display_name ?? ""}`}</p></div><button onClick={() => setSelectedPlayerId("")} className="text-cvc-muted hover:text-white" aria-label="Close"><X size={20} /></button></div>
        <p className="mt-3 text-sm leading-5 text-cvc-muted">{isFreePeriod ? "Free agent period: no bidding and nothing to confirm later. Click Claim now and this player goes straight onto your roster at a $1 salary and $0 FAAB. First come, first served while the window is open." : "This is a blind auction. Your bid is sealed until the next Thursday or Sunday 9:00am ET resolution. Highest bid wins. Ties go to the team with the worse record, then fewer points scored."}</p>

        {selectedPlayer ? <div className="mt-4 flex items-center justify-between gap-3 rounded-lg bg-white px-4 py-3 text-cvc-deep">
          <div className="flex items-center gap-3">{selectedPlayer.nfl_team ? <img src={teamLogo(selectedPlayer.nfl_team)} alt="" className="h-9 w-9 rounded-full bg-slate-100 object-contain" /> : null}<div><p className="font-bold">{selectedPlayer.display_name}</p><p className="text-xs text-slate-500">{selectedPlayer.position} · {selectedPlayer.nfl_team ?? "FA"}</p></div></div>
          <div className="text-right"><p className="text-[10px] font-bold uppercase tracking-[.06em] text-slate-500">FAAB Balance</p><p className="font-display text-xl text-emerald-700">${faabBalance.data?.balance ?? "—"}</p></div>
        </div> : null}

        <div className="mt-4 flex flex-wrap items-end gap-3">
          {isFreePeriod ? <div className="flex flex-col gap-1"><span className="text-[10px] font-black uppercase tracking-[.08em] text-cvc-muted">Claim price</span><span className="rounded-md border border-white/20 bg-black/20 px-3 py-2 text-sm text-white">$1 flat</span></div> : <label className="flex flex-col gap-1"><span className="text-[10px] font-black uppercase tracking-[.08em] text-cvc-muted">Bid ($1–$30)</span><input value={amount} onChange={event => setAmount(event.target.value.replace(/\D/g, ""))} className="w-28 rounded-md border border-white/20 bg-black/20 px-3 py-2 text-sm text-white" inputMode="numeric" placeholder="$0" /></label>}
        </div>

        {selectedPlayer?.awardDate ? (
          isFreePeriod
            ? (selectedPlayer?.heldForWaiver
                ? <p className="mt-3 rounded-md border border-red-400/40 bg-red-500/10 px-3 py-2 text-center text-xs font-semibold text-red-200">Cut less than 48 hours ago, not eligible for the free pickup yet. Once the 48-hour hold clears, at the earliest {new Date(selectedPlayer.awardDate).toLocaleString("en-US", { weekday: "long", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/New_York" })} ET, they'll be claimable again.</p>
                : <p className="mt-3 rounded-md border border-amber-400/40 bg-amber-500/10 px-3 py-2 text-center text-xs font-semibold text-amber-200">Awarded the moment you click Claim now</p>)
            : <p className="mt-3 rounded-md border border-amber-400/40 bg-amber-500/10 px-3 py-2 text-center text-xs font-semibold text-amber-200">If you win, awarded {new Date(selectedPlayer.awardDate).toLocaleString("en-US", { weekday: "long", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/New_York" })} ET</p>
        ) : null}

        {!isFreePeriod && selectedPlayerId ? (() => {
          const pool = pendingBidsByGroup.get(null) ?? [];
          const playerOf = (bid: any) => Array.isArray(bid.player) ? bid.player[0] : bid.player;
          const existingIndex = pool.findIndex((bid: any) => playerOf(bid)?.id === selectedPlayerId);
          const others = existingIndex >= 0 ? pool.length - 1 : pool.length;
          if (others < 1) return null;
          const limit = Math.max(...pool.map((bid: any) => bid.max_players_desired ?? 1));
          const total = others + 1;
          const rank = existingIndex >= 0 ? existingIndex + 1 : total;
          const over = total > limit;
          return <div className={over ? "mt-4 rounded-md border border-amber-400/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-200" : "mt-4 rounded-md border border-white/15 bg-white/5 px-3 py-2 text-xs text-cvc-muted"}>
            <p>You already have {others} claim{others === 1 ? "" : "s"} in your default pool, and you can win up to {limit} from it.{over ? ` Only ${limit} of the ${total} can win, and this claim ranks #${rank}. You can reorder on the Manage Bids tab.` : ` All ${total} can win.`}</p>
            {over ? <button type="button" onClick={() => setGroupMaxPlayers.mutate({ groupId: null, maxPlayers: Math.min(10, total) })} disabled={setGroupMaxPlayers.isPending} className="mt-2 rounded bg-amber-500 px-2.5 py-1 font-bold text-white hover:bg-amber-600">Raise my limit to {Math.min(10, total)}</button> : null}
          </div>;
        })() : null}

        <p className="mt-4 text-center text-xs text-cvc-muted">{waiver.data?.period?.label ?? "Waiver"}{isFreePeriod ? " · Pickups are awarded instantly" : " · Bids are blind until the commissioner's resolution runs"}</p>
        {submit.error ? <p className="mt-2 text-center text-sm text-red-300">{submit.error.message}</p> : null}

        <div className="mt-4 flex gap-3"><button onClick={() => setSelectedPlayerId("")} className="flex-1 rounded-lg border border-white/20 py-2.5 text-sm font-bold text-white hover:bg-white/10">Cancel</button><button disabled={submit.isPending || (!isFreePeriod && (Number(amount) < 1 || Number(amount) > 30))} onClick={() => submit.mutate({ playerId: selectedPlayerId, amount: isFreePeriod ? 1 : Number(amount) })} className="cvc-button-compact flex-[2] justify-center disabled:opacity-50">{submit.isPending ? (isFreePeriod ? "Claiming…" : "Submitting…") : isFreePeriod ? "Claim now" : `Submit $${Number(amount) || 0} bid`}</button></div>
        {isFreePeriod ? null : <p className="mt-3 text-[11px] leading-4 text-cvc-muted">Your claims share a limit on how many you can win. Change the limit or the order on the Manage Bids tab.</p>}
      </div>
    </div> : null}
    {confirmDialog.dialog}
    <Dialog open={Boolean(newGroupBidId)} onOpenChange={open => { if (!open) closeNewGroupDialog(); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Create a new claim group</DialogTitle>
          <DialogDescription>Give it a name and a max players to win -- this claim moves into it once created.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          <label className="grid gap-1.5 text-sm font-medium text-slate-700">Group name<Input value={newGroupLabel} onChange={event => setNewGroupLabel(event.target.value)} placeholder="e.g. Handcuffs" autoFocus /></label>
          <label className="grid gap-1.5 text-sm font-medium text-slate-700">Max players to win<Input type="number" min={1} max={10} value={newGroupMax} onChange={event => setNewGroupMax(event.target.value)} /></label>
        </div>
        {newGroupError ? <p className="text-sm font-medium text-red-600">{newGroupError}</p> : null}
        <DialogFooter>
          <Button type="button" variant="outline" disabled={createGroup.isPending || assignToGroup.isPending} onClick={closeNewGroupDialog}>Cancel</Button>
          <Button type="button" disabled={createGroup.isPending || assignToGroup.isPending} onClick={submitNewGroup}>{createGroup.isPending || assignToGroup.isPending ? "Creating…" : "Create group"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </div>;
}
