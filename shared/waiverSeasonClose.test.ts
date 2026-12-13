import { describe, expect, it } from "vitest";
import { WAIVER_SEASON_CLOSE, formatWaiverSeasonClose, waiversClosedForSeason } from "./waiverSeasonClose";

describe("waiver wire season close", () => {
  it("is 1:00 PM Eastern on Sunday Dec 13 2026", () => {
    expect(formatWaiverSeasonClose()).toBe("Sun, Dec 13, 1:00 PM ET");
    expect(WAIVER_SEASON_CLOSE.toISOString()).toBe("2026-12-13T18:00:00.000Z");
  });

  it("is open one second before and closed from the instant on", () => {
    expect(waiversClosedForSeason(new Date("2026-12-13T17:59:59.000Z"))).toBe(false);
    expect(waiversClosedForSeason(new Date("2026-12-13T18:00:00.000Z"))).toBe(true);
    expect(waiversClosedForSeason(new Date("2026-12-15T14:00:00.000Z"))).toBe(true); // the Tuesday the next bid period would have opened
  });
});
