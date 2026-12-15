import { matchupWinner } from "./matchupTiebreak";

/** One team's regular-season line, as the overview and the playoff seeding read it. */
export type SeasonRecord = { wins: number; losses: number; pointsFor: number; pointsAgainst: number; divisionWins: number; divisionLosses: number };

export type RecordMatchup = { home_franchise_id: string; away_franchise_id: string; home_score: number | string | null; away_score: number | string | null; tiebreak_winner_franchise_id?: string | null };

/** Records from a set of FINAL regular-season matchups. The caller filters the weeks;
 * this adds them up one way for the standings page and the server's playoff rounds.
 * A level score has already been put through the top-starter rule (tiebreak id). */
export function computeSeasonRecords(franchises: { id: string; division_name?: string | null }[], finalMatchups: RecordMatchup[]): Map<string, SeasonRecord> {
  const records = new Map<string, SeasonRecord>(franchises.map(franchise => [franchise.id, { wins: 0, losses: 0, pointsFor: 0, pointsAgainst: 0, divisionWins: 0, divisionLosses: 0 }]));
  const divisionOf = new Map(franchises.map(franchise => [franchise.id, franchise.division_name ?? null]));
  for (const matchup of finalMatchups) {
    const home = records.get(matchup.home_franchise_id); const away = records.get(matchup.away_franchise_id);
    if (!home || !away) continue;
    const homeScore = Number(matchup.home_score ?? 0); const awayScore = Number(matchup.away_score ?? 0);
    const sameDivision = divisionOf.get(matchup.home_franchise_id) === divisionOf.get(matchup.away_franchise_id);
    home.pointsFor += homeScore; home.pointsAgainst += awayScore; away.pointsFor += awayScore; away.pointsAgainst += homeScore;
    const winnerId = matchupWinner({ home_franchise_id: matchup.home_franchise_id, away_franchise_id: matchup.away_franchise_id, home_score: homeScore, away_score: awayScore, tiebreak_winner_franchise_id: matchup.tiebreak_winner_franchise_id ?? null });
    if (winnerId === matchup.home_franchise_id) { home.wins += 1; away.losses += 1; if (sameDivision) { home.divisionWins += 1; away.divisionLosses += 1; } }
    if (winnerId === matchup.away_franchise_id) { away.wins += 1; home.losses += 1; if (sameDivision) { away.divisionWins += 1; home.divisionLosses += 1; } }
  }
  return records;
}
