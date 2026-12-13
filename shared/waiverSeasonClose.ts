/**
 * CVC waiver wire close for the season (commissioner call, Dec 13 2026): the free
 * agent period on Sunday, December 13, 2026 is the last one. It closes at 1:00 PM ET
 * and nothing opens after it. The playoffs run on the rosters owners have at that
 * moment.
 *
 * This has to be a real cutoff in code, not just the last period expiring: the
 * waiver resolver opens the next period automatically every time one closes, and
 * would otherwise open a Tuesday bid period on its own.
 *
 * Stored as the exact UTC instant so there is no timezone arithmetic anywhere else:
 * 1:00 PM Eastern on Dec 13 is Eastern Standard Time (UTC-5), i.e. 18:00 UTC.
 * To move it for a future season, change this one line.
 */
export const WAIVER_SEASON_CLOSE_UTC = "2026-12-13T18:00:00.000Z";
export const WAIVER_SEASON_CLOSE = new Date(WAIVER_SEASON_CLOSE_UTC);

export function waiversClosedForSeason(now: Date = new Date()): boolean {
  return now.getTime() >= WAIVER_SEASON_CLOSE.getTime();
}

/** "Sun, Dec 13, 1:00 PM ET" */
export function formatWaiverSeasonClose(): string {
  const text = WAIVER_SEASON_CLOSE.toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/New_York" });
  return `${text} ET`;
}

export const WAIVERS_CLOSED_MESSAGE = "The waiver wire is closed for the season. No more claims or free agent pickups.";
