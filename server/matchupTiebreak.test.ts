import { describe, expect, it, vi } from "vitest";

// The resolver's only dependency is the Supabase client, so making every query throw
// is the whole failure mode: a transient error on the one scoped read it does.
vi.mock("./supabase", () => ({
  supabase: { from: () => { throw new Error("supabase unreachable"); } },
  unwrap: (result: any) => result?.data ?? null,
}));

import { withTiebreaks } from "./matchupTiebreak";

const matchup = (id: string, homeScore: number | null, awayScore: number | null, resultState: string) =>
  ({ id, schedule_week_id: "week-1", home_franchise_id: `${id}-home`, away_franchise_id: `${id}-away`, home_score: homeScore, away_score: awayScore, result_state: resultState });

describe("withTiebreaks when the resolver fails", () => {
  it("still returns every matchup, with no winner, instead of failing league.overview", async () => {
    const input = [matchup("m1", 100, 100, "final"), matchup("m2", 120.5, 118.25, "final"), matchup("m3", null, null, "upcoming")];
    const output = await withTiebreaks(input);
    expect(output).toHaveLength(3);
    expect(output.map(row => row.id)).toEqual(["m1", "m2", "m3"]);
    expect(output.map(row => row.tiebreak_winner_franchise_id)).toEqual([null, null, null]);
    expect(output.map(row => row.tiebreak_note)).toEqual([null, null, null]);
    // Every other field survives untouched, so the standings math still has its scores.
    expect(output[1]).toMatchObject({ home_score: 120.5, away_score: 118.25, result_state: "final" });
  });

  it("a tie nothing broke counts for neither side, as CVC behaved before the rule", async () => {
    const [tie] = await withTiebreaks([matchup("m1", 100, 100, "final")]);
    const { matchupWinner } = await import("../shared/matchupTiebreak");
    expect(matchupWinner(tie)).toBeNull();
  });

  it("asks nothing of the database when no final matchup ended level", async () => {
    // Would throw if it queried: upcoming rows have null scores that both coerce to 0.
    const output = await withTiebreaks([matchup("m1", 120, 118, "final"), matchup("m2", null, null, "upcoming"), matchup("m3", 0, 0, "live")]);
    expect(output.map(row => row.tiebreak_winner_franchise_id)).toEqual([null, null, null]);
  });
});
