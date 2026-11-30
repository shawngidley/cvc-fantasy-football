import { supabase, unwrap } from "./supabase";
import { decideTiedMatchup, type TopStarter } from "../shared/matchupTiebreak";

export type TiedMatchupInput = { id: string; schedule_week_id: string; home_franchise_id: string; away_franchise_id: string };
export type TiedMatchupResolution = { winnerFranchiseId: string | null; note: string };

/** Resolves tied final matchups by each side's highest-scoring starter that week,
 * read from the frozen lineup snapshot and the persisted weekly stat rows. Both exist
 * for every finalized week, so this needs no new storage. Returns an entry per
 * matchup; a tie nothing could break comes back with winnerFranchiseId null. */
export async function resolveTiedMatchups(matchups: TiedMatchupInput[]): Promise<Map<string, TiedMatchupResolution>> {
  const result = new Map<string, TiedMatchupResolution>();
  if (!matchups.length) return result;
  const weekIds = Array.from(new Set(matchups.map(matchup => matchup.schedule_week_id)));
  // One read per tied week, each scoped to that week (lineupReadScope.test.ts: a
  // season-wide snapshot read would pass Supabase's 1000-row cap mid-season).
  const perWeek = await Promise.all(weekIds.map(async weekId => {
    const [snapshots, stats] = await Promise.all([
      supabase.from("weekly_lineup_snapshot").select("schedule_week_id, franchise_id, slot_code, player:player_id(id, display_name)").eq("schedule_week_id", weekId),
      supabase.from("cvc_player_weekly_stat").select("schedule_week_id, player_id, fantasy_points").eq("schedule_week_id", weekId),
    ]);
    return { snapshots: (unwrap(snapshots) ?? []) as any[], stats: unwrap(stats) ?? [] };
  }));
  const pointsByWeekPlayer = new Map<string, number>();
  for (const week of perWeek) for (const row of week.stats) pointsByWeekPlayer.set(`${row.schedule_week_id}|${row.player_id}`, Number(row.fantasy_points ?? 0));
  const topByWeekFranchise = new Map<string, TopStarter>();
  for (const row of perWeek.flatMap(week => week.snapshots)) {
    if (String(row.slot_code ?? "").toUpperCase() === "BENCH") continue;
    const player = Array.isArray(row.player) ? row.player[0] : row.player;
    if (!player) continue;
    const points = pointsByWeekPlayer.get(`${row.schedule_week_id}|${player.id}`);
    if (points === undefined) continue;
    const key = `${row.schedule_week_id}|${row.franchise_id}`;
    const current = topByWeekFranchise.get(key);
    if (!current || points > current.points) topByWeekFranchise.set(key, { playerName: player.display_name, points });
  }
  for (const matchup of matchups) {
    const decision = decideTiedMatchup(topByWeekFranchise.get(`${matchup.schedule_week_id}|${matchup.home_franchise_id}`) ?? null, topByWeekFranchise.get(`${matchup.schedule_week_id}|${matchup.away_franchise_id}`) ?? null);
    result.set(matchup.id, { winnerFranchiseId: decision.winner === "home" ? matchup.home_franchise_id : decision.winner === "away" ? matchup.away_franchise_id : null, note: decision.note });
  }
  return result;
}

/** Attaches tiebreak_winner_franchise_id (and a note) to every final matchup that
 * ended level, so matchupWinner() can decide it. Non-tied matchups pass through.
 *
 * A failed resolve degrades to an unbroken tie rather than propagating. This runs
 * inside league.overview, whose result backs standings, the schedule, the playoff
 * picture and the homepage, so letting one scoped read take all of that down -- during
 * exactly the week people refresh most -- is worse than losing the tiebreak for a
 * refresh. Without the tiebreak a level matchup counts for neither side, which is how
 * CVC behaved before the rule existed. */
export async function withTiebreaks<T extends TiedMatchupInput & { home_score: number | string | null; away_score: number | string | null; result_state?: string | null }>(matchups: T[]): Promise<(T & { tiebreak_winner_franchise_id: string | null; tiebreak_note: string | null })[]> {
  const tied = matchups.filter(matchup => matchup.result_state === "final" && Number(matchup.home_score ?? 0) === Number(matchup.away_score ?? 0));
  const resolved = await resolveTiedMatchups(tied).catch(() => new Map<string, TiedMatchupResolution>());
  return matchups.map(matchup => {
    const resolution = resolved.get(matchup.id);
    return { ...matchup, tiebreak_winner_franchise_id: resolution?.winnerFranchiseId ?? null, tiebreak_note: resolution?.note ?? null };
  });
}
