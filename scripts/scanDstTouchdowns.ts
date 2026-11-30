/**
 * Read-only audit: for every finalized week, each started D/ST whose STORED touchdown
 * count (cvc_player_weekly_stat.def_td, what the week was scored on) differs from
 * ESPN's scoring plays in either direction -- a Tank01 double count (stored 2, real 1)
 * or a missed return (stored 0, real 1) -- with the owner, the plays, the point
 * change, and whether correcting it would flip a head-to-head result or weekly skin.
 *
 * It changes nothing. It never writes to Supabase.
 *
 * Run from the repo root with the server's env (SUPABASE_URL, SUPABASE_SECRET_KEY)
 * on a network that can reach site.api.espn.com:
 *
 *   pnpm tsx scripts/scanDstTouchdowns.ts
 *
 * Optional week numbers limit the scan:  pnpm tsx scripts/scanDstTouchdowns.ts 3 7
 */
import { supabase, unwrap } from "../server/supabase";
import { classifyEspnScoringPlay, isDstTouchdownClass, parseEspnDstTouchdowns } from "../shared/espnDstTouchdowns";
import { normalizeTeam } from "../server/cvcScoringShared";
import { SKIN_THRESHOLD } from "../server/cvcSkins";

const ESPN = "https://site.api.espn.com/apis/site/v2/sports/football/nfl";

type Diff = { week: number; team: string; owner: string; franchiseId: string; stored: number; espn: number; delta: number; plays: string[] };

async function espnJson(url: string): Promise<any | null> {
  try {
    const response = await fetch(url);
    return response.ok ? response.json() : null;
  } catch (error) {
    console.warn(`ESPN fetch failed (${url}): ${error instanceof Error ? error.message : String(error)}`);
    return null;
  }
}

async function main() {
  const onlyWeeks = new Set(process.argv.slice(2).map(Number).filter(Number.isFinite));
  // Pick the season the way the app does (getCurrentLeagueAndSeason in
  // server/routers/league.ts): the row flagged is_current. Highest `year` is WRONG --
  // a future season row exists to hold next year's tradeable rookie picks (2027 at the
  // time of writing) and it has no weeks, no rosters and no snapshots, so ordering by
  // year silently scanned an empty season and reported that nothing was affected.
  const league = unwrap(await supabase.from("league").select("id").eq("slug", "cvc-auction-football").single());
  if (!league) throw new Error("CVC league not found.");
  const season = unwrap(await supabase.from("season").select("id, year").eq("league_id", league.id).eq("is_current", true).limit(1).maybeSingle())
    ?? unwrap(await supabase.from("season").select("id, year").eq("league_id", league.id).order("year", { ascending: false }).limit(1).maybeSingle());
  if (!season) throw new Error("No season found.");
  console.log(`Scanning CVC season ${season.year} (${season.id})`);
  const rules = unwrap(await supabase.from("scoring_rule").select("stat_key, value, applies_to_positions").eq("season_id", season.id)) ?? [];
  const tdRule = rules.find(rule => rule.stat_key === "defensive_touchdown" && (!rule.applies_to_positions?.length || rule.applies_to_positions.includes("DST")));
  const pointsPerTd = Number(tdRule?.value ?? 6);
  const weeks = (unwrap(await supabase.from("schedule_week").select("id, week_number, label").eq("season_id", season.id).eq("status", "final").order("week_number")) ?? []).filter(w => !onlyWeeks.size || onlyWeeks.has(w.week_number));
  const lastWeekNumber = Math.max(...((unwrap(await supabase.from("schedule_week").select("week_number").eq("season_id", season.id)) ?? []).map(w => w.week_number)));

  const diffs: Diff[] = [];
  const flips: string[] = [];

  for (const week of weeks) {
    const snapshots = unwrap(await supabase.from("weekly_lineup_snapshot").select("franchise_id, slot_code, franchise:franchise_id(name), player:player_id(id, display_name, position, nfl_team)").eq("schedule_week_id", week.id)) ?? [];
    const startersByTeam = new Map<string, { franchiseId: string; franchiseName: string; label: string; playerId: string }>();
    for (const row of snapshots as any[]) {
      const player = Array.isArray(row.player) ? row.player[0] : row.player;
      const franchise = Array.isArray(row.franchise) ? row.franchise[0] : row.franchise;
      const position = player?.position === "DEF" ? "DST" : player?.position;
      if (!player || position !== "DST" || String(row.slot_code ?? "").toUpperCase() === "BENCH") continue;
      startersByTeam.set(normalizeTeam(player.nfl_team ?? ""), { franchiseId: row.franchise_id, franchiseName: franchise?.name ?? row.franchise_id, label: player.display_name, playerId: player.id });
    }
    if (!startersByTeam.size) { console.log(`${week.label}: no D/ST started`); continue; }

    const scoreboard = await espnJson(`${ESPN}/scoreboard?dates=${season.year}&seasontype=2&week=${week.week_number}`);
    const games: { id: string; teams: string[] }[] = (scoreboard?.events ?? []).map((event: any) => ({
      id: String(event.id),
      teams: (event.competitions?.[0]?.competitors ?? []).map((c: any) => normalizeTeam(c.team?.abbreviation ?? "")),
    }));

    const deltaByFranchise = new Map<string, number>();
    for (const game of games.filter(g => g.teams.some(t => startersByTeam.has(t)))) {
      const summary = await espnJson(`${ESPN}/summary?event=${game.id}`);
      if (!summary) { console.warn(`${week.label}: ESPN summary ${game.id} unavailable`); continue; }
      const espnCounts = parseEspnDstTouchdowns(summary);
      if (!espnCounts) { console.warn(`${week.label}: ESPN summary ${game.id} has no scoring plays; skipped (never assumed zero)`); continue; }
      for (const [espnTeam, espnCount] of Array.from(espnCounts)) {
        const team = normalizeTeam(espnTeam);
        const starter = startersByTeam.get(team);
        if (!starter) continue;
        const storedRow = unwrap(await supabase.from("cvc_player_weekly_stat").select("def_td").eq("schedule_week_id", week.id).eq("player_id", starter.playerId).maybeSingle());
        const stored = Number(storedRow?.def_td ?? 0);
        if (stored === espnCount) continue;
        const plays = (summary.scoringPlays ?? []).filter((p: any) => String(p.team?.abbreviation ?? "").toUpperCase() === espnTeam && isDstTouchdownClass(classifyEspnScoringPlay(p))).map((p: any) => `${p.type?.text ?? "(no type)"}: ${p.text}`);
        const delta = (espnCount - stored) * pointsPerTd;
        diffs.push({ week: week.week_number, team: team.toUpperCase(), owner: starter.franchiseName, franchiseId: starter.franchiseId, stored, espn: espnCount, delta, plays });
        deltaByFranchise.set(starter.franchiseId, (deltaByFranchise.get(starter.franchiseId) ?? 0) + delta);
      }
    }
    if (!deltaByFranchise.size) continue;

    const matchups = unwrap(await supabase.from("matchup").select("home_franchise_id, away_franchise_id, home_score, away_score, home:home_franchise_id(name), away:away_franchise_id(name)").eq("schedule_week_id", week.id)) ?? [];
    const scoreNow = new Map<string, number>();
    for (const m of matchups as any[]) {
      const home = Number(m.home_score ?? 0), away = Number(m.away_score ?? 0);
      const homeNew = home + (deltaByFranchise.get(m.home_franchise_id) ?? 0);
      const awayNew = away + (deltaByFranchise.get(m.away_franchise_id) ?? 0);
      scoreNow.set(m.home_franchise_id, homeNew); scoreNow.set(m.away_franchise_id, awayNew);
      const sign = (a: number, b: number) => Math.sign(Math.round((a - b) * 100));
      if (sign(home, away) !== sign(homeNew, awayNew)) {
        const n = (x: any) => (Array.isArray(x) ? x[0] : x)?.name;
        flips.push(`${week.label} HEAD-TO-HEAD FLIPS: ${n(m.home)} ${home.toFixed(2)} vs ${n(m.away)} ${away.toFixed(2)} becomes ${homeNew.toFixed(2)} vs ${awayNew.toFixed(2)}`);
      }
    }

    const skin = unwrap(await supabase.from("cvc_skin").select("status, winner_franchise_id").eq("season_id", season.id).eq("week_number", week.week_number).maybeSingle());
    if (skin) {
      const scores = Array.from(scoreNow.entries());
      const max = Math.max(...scores.map(([, s]) => s));
      const top = scores.filter(([, s]) => s === max).map(([id]) => id);
      const isLast = week.week_number === lastWeekNumber;
      const newStatus = top.length === 1 && (isLast || max >= SKIN_THRESHOLD) ? "won" : "pushed";
      const newWinner = newStatus === "won" ? top[0] : null;
      if (newStatus !== skin.status || newWinner !== (skin.winner_franchise_id ?? null)) {
        flips.push(`${week.label} SKIN CHANGES: was ${skin.status}${skin.winner_franchise_id ? ` (winner ${skin.winner_franchise_id})` : ""}, would be ${newStatus}${newWinner ? ` (winner ${newWinner})` : ""}`);
      }
    }
  }

  console.log("\n=== Started D/STs whose stored touchdown count differs from ESPN ===");
  if (!diffs.length) console.log("None. Every finalized week's started D/ST matches ESPN.");
  for (const d of diffs) {
    console.log(`Week ${d.week}  ${d.team} D/ST  started by ${d.owner}: stored ${d.stored}, ESPN ${d.espn}  (${d.delta > 0 ? "+" : ""}${d.delta.toFixed(2)} pts)`);
    for (const play of d.plays) console.log(`    ${play}`);
  }
  console.log("\n=== Results that would flip ===");
  if (!flips.length) console.log("None. No head-to-head result or weekly skin changes.");
  for (const line of flips) console.log(line);
  console.log("\nNothing was written. Finalized scores and standings are unchanged.");
}

main().catch(error => { console.error(error); process.exit(1); });
