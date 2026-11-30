/** Whether a current-season player with no cvc_season_stats_current row may fall back
 * to the legacy player_season_stat table (raw Tank01 season totals).
 *
 * Never for a team defense. A D/ST's season line must come from the weekly rows, which
 * are built from the same ESPN-corrected stat lines that score each week (see
 * shared/espnDstTouchdowns). The legacy table's D/ST touchdown counts are raw Tank01
 * and can be inflated, so showing them would reintroduce the exact number the weekly
 * path corrects. Every defense gets a weekly row from the finalizer, so a missing
 * current row for a D/ST is a finalize problem to surface, not something to paper
 * over with the wrong total. Skill players keep the fallback: their legacy totals come
 * from Tank01 fields nothing has found unreliable. */
export function legacySeasonStatsFallbackAllowed(position: string | null | undefined): boolean {
  const normalized = (position ?? "").trim().toUpperCase();
  return normalized !== "DST" && normalized !== "DEF";
}
