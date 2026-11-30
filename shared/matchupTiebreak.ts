/**
 * CVC tied-matchup rule (commissioner, Nov 30 2026): when two teams finish a week with
 * the same score, the win goes to the team whose ACTIVE lineup had the single
 * highest-scoring player that week. Bench players don't count.
 *
 * Everything that decides a matchup's winner goes through matchupWinner so the rule
 * lives in one place: the standings record, head-to-head, streaks, the playoff
 * seeding engine, the FAAB "worse record" tiebreak, and the results page.
 */

export type TopStarter = { playerName: string; points: number };

export type TiedMatchupDecision = { winner: "home" | "away"; note: string } | { winner: null; note: string };

/** Decides a tied matchup from each side's best starter. Still tied if the two best
 * starters scored exactly the same, or if either side has no starters to compare. */
export function decideTiedMatchup(home: TopStarter | null, away: TopStarter | null): TiedMatchupDecision {
  if (!home || !away) return { winner: null, note: "Tie: starter scores unavailable to break it" };
  if (home.points > away.points) return { winner: "home", note: `Tie broken by top starter: ${home.playerName} ${home.points.toFixed(2)} vs ${away.playerName} ${away.points.toFixed(2)}` };
  if (away.points > home.points) return { winner: "away", note: `Tie broken by top starter: ${away.playerName} ${away.points.toFixed(2)} vs ${home.playerName} ${home.points.toFixed(2)}` };
  return { winner: null, note: `Tie stands: top starters also tied at ${home.points.toFixed(2)} (${home.playerName}, ${away.playerName})` };
}

export type WinnerDecidable = { home_franchise_id: string; away_franchise_id: string; home_score: number | string | null; away_score: number | string | null; tiebreak_winner_franchise_id?: string | null };

/** The winning franchise id of a final matchup, or null for a tie nothing broke. */
export function matchupWinner(matchup: WinnerDecidable): string | null {
  const home = Number(matchup.home_score ?? 0);
  const away = Number(matchup.away_score ?? 0);
  if (home > away) return matchup.home_franchise_id;
  if (away > home) return matchup.away_franchise_id;
  return matchup.tiebreak_winner_franchise_id ?? null;
}
