import { describe, expect, it } from "vitest";
import { decideTiedMatchup, matchupWinner } from "./matchupTiebreak";

describe("tied matchup goes to the team with the highest-scoring active player", () => {
  it("picks the side whose best starter scored more, and says who", () => {
    const decision = decideTiedMatchup({ playerName: "Josh Allen", points: 31.4 }, { playerName: "Bijan Robinson", points: 28.9 });
    expect(decision.winner).toBe("home");
    expect(decision.note).toContain("Josh Allen 31.40");
    expect(decideTiedMatchup({ playerName: "A", points: 10 }, { playerName: "B", points: 10.01 }).winner).toBe("away");
  });

  it("leaves the tie standing when the top starters also tie, or when a side has nothing to compare", () => {
    expect(decideTiedMatchup({ playerName: "A", points: 20 }, { playerName: "B", points: 20 }).winner).toBeNull();
    expect(decideTiedMatchup(null, { playerName: "B", points: 20 }).winner).toBeNull();
  });

  it("matchupWinner uses the score first and the stored tiebreak only on an exact tie", () => {
    const base = { home_franchise_id: "H", away_franchise_id: "A" };
    expect(matchupWinner({ ...base, home_score: "120.50", away_score: "118.20" })).toBe("H");
    expect(matchupWinner({ ...base, home_score: 100, away_score: 100, tiebreak_winner_franchise_id: "A" })).toBe("A");
    expect(matchupWinner({ ...base, home_score: 100, away_score: 100 })).toBeNull();
    expect(matchupWinner({ ...base, home_score: 101, away_score: 100, tiebreak_winner_franchise_id: "A" })).toBe("H");
  });
});
