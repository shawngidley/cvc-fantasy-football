/**
 * Where the regular season ends. `season.regular_season_weeks` (14 for CVC 2026) is
 * the last week that counts toward records, points, streaks, head-to-head, waiver
 * priority, skins and playoff seeding. Weeks after it are the playoffs and the toilet
 * bowl: real matchups with real scores, but they never move a standing.
 */
export const DEFAULT_REGULAR_SEASON_WEEKS = 14;

export function regularSeasonWeekCount(season: { regular_season_weeks?: number | string | null } | null | undefined): number {
  const value = Number(season?.regular_season_weeks);
  return Number.isFinite(value) && value > 0 ? value : DEFAULT_REGULAR_SEASON_WEEKS;
}

export function isRegularSeasonWeek(weekNumber: number | null | undefined, regularSeasonWeeks: number): boolean {
  return typeof weekNumber === "number" && Number.isFinite(weekNumber) && weekNumber >= 1 && weekNumber <= regularSeasonWeeks;
}
