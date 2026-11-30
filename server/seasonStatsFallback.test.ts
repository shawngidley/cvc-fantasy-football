import { describe, expect, it } from "vitest";
import { legacySeasonStatsFallbackAllowed } from "./seasonStatsFallback";

describe("legacy season-stats fallback", () => {
  it("is never used for a team defense, under either position spelling", () => {
    expect(legacySeasonStatsFallbackAllowed("DST")).toBe(false);
    expect(legacySeasonStatsFallbackAllowed("DEF")).toBe(false);
    expect(legacySeasonStatsFallbackAllowed(" dst ")).toBe(false);
  });

  it("still applies to skill players and kickers, and to a row with no position", () => {
    for (const position of ["QB", "RB", "WR", "TE", "K", null, undefined, ""]) expect(legacySeasonStatsFallbackAllowed(position)).toBe(true);
  });
});
