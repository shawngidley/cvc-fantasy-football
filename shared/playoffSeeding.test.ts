import { describe, expect, it } from "vitest";
import { computePlayoffPicture, type SeedingGame, type SeedingTeam } from "./playoffSeeding";

const team = (id: string, division: "East" | "West", wins: number, losses: number, pointsFor: number, divisionWins = 0, divisionLosses = 0, displayOrder = 0): SeedingTeam =>
  ({ id, name: id, division, wins, losses, pointsFor, divisionWins, divisionLosses, displayOrder });
const game = (homeId: string, awayId: string, homeScore: number, awayScore: number): SeedingGame => ({ homeId, awayId, homeScore, awayScore });

describe("CVC playoff seeding, NFL style, six teams", () => {
  it("division winners take seeds 1 and 2 with byes even when a wild card has a better record; four wild cards follow by record", () => {
    const teams = [
      team("E1", "East", 9, 4, 1500), team("E2", "East", 8, 5, 1400), team("E3", "East", 6, 7, 1300), team("E4", "East", 4, 9, 1200), team("E5", "East", 2, 11, 1100),
      team("W1", "West", 7, 6, 1450), team("W2", "West", 7, 6, 1350), team("W3", "West", 5, 8, 1250), team("W4", "West", 3, 10, 1150), team("W5", "West", 1, 12, 1000),
    ];
    const picture = computePlayoffPicture(teams, [game("W1", "W2", 30, 20)]);
    expect(picture.seeds.map(s => [s.seed, s.id, s.status])).toEqual([
      [1, "E1", "bye"], [2, "W1", "bye"], [3, "E2", "wild_card"], [4, "W2", "wild_card"], [5, "E3", "wild_card"], [6, "W3", "wild_card"],
      [7, "E4", "out"], [8, "W4", "out"], [9, "E5", "out"], [10, "W5", "out"],
    ]);
    expect(picture.seeds[1].tiebreak).toContain("head-to-head");
  });

  it("a divisional tie goes head-to-head, then division record, then points scored", () => {
    const base = [team("E3", "East", 3, 10, 1000), team("E4", "East", 2, 11, 900), team("E5", "East", 1, 12, 800), team("W1", "West", 10, 3, 1600), team("W2", "West", 5, 8, 1200), team("W3", "West", 4, 9, 1100), team("W4", "West", 3, 10, 1000), team("W5", "West", 2, 11, 900)];
    // Head-to-head decides.
    let picture = computePlayoffPicture([team("E1", "East", 8, 5, 1400, 5, 3), team("E2", "East", 8, 5, 1500, 6, 2), ...base], [game("E1", "E2", 24, 20), game("E2", "E1", 17, 21)]);
    expect(picture.seeds.find(s => s.divisionWinner && s.division === "East")!.id).toBe("E1");
    expect(picture.seeds.find(s => s.id === "E1")!.tiebreak).toContain("head-to-head (2-0)");
    // Split head-to-head: division record decides.
    picture = computePlayoffPicture([team("E1", "East", 8, 5, 1400, 5, 3), team("E2", "East", 8, 5, 1500, 6, 2), ...base], [game("E1", "E2", 24, 20), game("E2", "E1", 21, 17)]);
    expect(picture.seeds.find(s => s.divisionWinner && s.division === "East")!.id).toBe("E2");
    expect(picture.seeds.find(s => s.id === "E2")!.tiebreak).toContain("division record");
    // Split head-to-head and equal division record: points scored decides.
    picture = computePlayoffPicture([team("E1", "East", 8, 5, 1400, 6, 2), team("E2", "East", 8, 5, 1500, 6, 2), ...base], [game("E1", "E2", 24, 20), game("E2", "E1", 21, 17)]);
    expect(picture.seeds.find(s => s.divisionWinner && s.division === "East")!.id).toBe("E2");
    expect(picture.seeds.find(s => s.id === "E2")!.tiebreak).toContain("points scored");
  });

  it("a cross-division tie between division winners is head-to-head, then points, with no division-record step", () => {
    const teams = [team("E1", "East", 9, 4, 1400, 8, 0), team("W1", "West", 9, 4, 1500, 4, 4), team("E2", "East", 5, 8, 1000), team("E3", "East", 4, 9, 900), team("E4", "East", 3, 10, 800), team("E5", "East", 2, 11, 700), team("W2", "West", 5, 8, 1000), team("W3", "West", 4, 9, 900), team("W4", "West", 3, 10, 800), team("W5", "West", 2, 11, 700)];
    const noMeeting = computePlayoffPicture(teams, []);
    expect(noMeeting.seeds[0].id).toBe("W1"); // more points; East's perfect division record does not matter cross-division
    expect(noMeeting.seeds[0].tiebreak).toContain("points scored");
    const met = computePlayoffPicture(teams, [game("E1", "W1", 30, 10)]);
    expect(met.seeds[0].id).toBe("E1");
  });

  it("wild-card tie with two teams from one division resolves that division first, then goes cross-division", () => {
    const teams = [
      team("E1", "East", 10, 3, 1600), team("W1", "West", 10, 3, 1550),
      team("E2", "East", 7, 6, 1300, 4, 4), team("E3", "East", 7, 6, 1450, 5, 3), team("W2", "West", 7, 6, 1400, 4, 4),
      team("E4", "East", 3, 10, 900), team("E5", "East", 2, 11, 800), team("W3", "West", 3, 10, 900), team("W4", "West", 2, 11, 800), team("W5", "West", 1, 12, 700),
    ];
    // E2 beat E3 head-to-head, so E2 is East's representative even though E3 has more points and a better division record.
    // Cross-division, E2 (1300) vs W2 (1400), no meeting: W2 takes seed 3 on points, then E2 seed 4, then E3 seed 5.
    const picture = computePlayoffPicture(teams, [game("E2", "E3", 28, 21)]);
    expect(picture.seeds.slice(2, 5).map(s => s.id)).toEqual(["W2", "E2", "E3"]);
    expect(picture.seeds[2].tiebreak).toContain("points scored");
    expect(picture.seeds[3].tiebreak).toContain("head-to-head");
  });

  it("three-way head-to-head only counts a sweep; otherwise the group moves to the next step together", () => {
    const common = [team("E1", "East", 11, 2, 1700), team("W1", "West", 11, 2, 1650), team("E5", "East", 1, 12, 700), team("W4", "West", 2, 11, 800), team("W5", "West", 1, 12, 700), team("W2", "West", 5, 8, 1000), team("W3", "West", 4, 9, 950)];
    const tied = [team("E2", "East", 7, 6, 1300, 5, 3), team("E3", "East", 7, 6, 1350, 5, 3), team("E4", "East", 7, 6, 1250, 5, 3)];
    // Circular: E2 beat E3, E3 beat E4, E4 beat E2. No sweep, so head-to-head is skipped; division record ties; points scored
    // gives E3 the first spot. The remaining two restart from step 1, and E4 beat E2 head-to-head.
    const circular = computePlayoffPicture([...common, ...tied], [game("E2", "E3", 20, 10), game("E3", "E4", 20, 10), game("E4", "E2", 20, 10)]);
    expect(circular.seeds.slice(2, 5).map(s => s.id)).toEqual(["E3", "E4", "E2"]);
    expect(circular.seeds[3].tiebreak).toContain("head-to-head (1-0)");
    expect(circular.seeds[2].tiebreak).toContain("points scored");
    expect(circular.seeds[2].tiebreak).not.toContain("head-to-head");
    // Sweep: E4 beat both others, so E4 goes first despite the fewest points.
    const sweep = computePlayoffPicture([...common, ...tied], [game("E4", "E2", 20, 10), game("E4", "E3", 20, 10), game("E2", "E3", 20, 10)]);
    expect(sweep.seeds[2].id).toBe("E4");
    expect(sweep.seeds[2].tiebreak).toContain("sweep");
  });

  it("flags a tie that no step can break, instead of silently picking", () => {
    const teams = [team("E1", "East", 8, 5, 1400, 5, 3, 2), team("E2", "East", 8, 5, 1400, 5, 3, 1), team("E3", "East", 3, 10, 910), team("E4", "East", 2, 11, 810), team("E5", "East", 1, 12, 700), team("W1", "West", 9, 4, 1500), team("W2", "West", 5, 8, 1000), team("W3", "West", 4, 9, 950), team("W4", "West", 3, 10, 900), team("W5", "West", 2, 11, 800)];
    const picture = computePlayoffPicture(teams, [game("E1", "E2", 20, 20)]);
    const east = picture.seeds.find(s => s.divisionWinner && s.division === "East")!;
    expect(east.unresolved).toBe(true);
    expect(east.tiebreak).toContain("commissioner decides");
    expect(picture.notes).toHaveLength(1);
  });
});
