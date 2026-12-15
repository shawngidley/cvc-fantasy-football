import { describe, expect, it } from "vitest";
import { computePlayoffPicture, type SeedingTeam } from "./playoffSeeding";
import { nextPostseasonRound } from "./postseasonRounds";
import { computeSeasonRecords } from "./seasonRecords";

const teams: SeedingTeam[] = [
  { id: "e1", name: "East One", division: "East", wins: 11, losses: 3, pointsFor: 1500, divisionWins: 6, divisionLosses: 2, displayOrder: 1 },
  { id: "w1", name: "West One", division: "West", wins: 10, losses: 4, pointsFor: 1450, divisionWins: 6, divisionLosses: 2, displayOrder: 2 },
  { id: "e2", name: "East Two", division: "East", wins: 9, losses: 5, pointsFor: 1400, divisionWins: 5, divisionLosses: 3, displayOrder: 3 },
  { id: "w2", name: "West Two", division: "West", wins: 8, losses: 6, pointsFor: 1350, divisionWins: 4, divisionLosses: 4, displayOrder: 4 },
  { id: "e3", name: "East Three", division: "East", wins: 7, losses: 7, pointsFor: 1300, divisionWins: 4, divisionLosses: 4, displayOrder: 5 },
  { id: "w3", name: "West Three", division: "West", wins: 6, losses: 8, pointsFor: 1250, divisionWins: 3, divisionLosses: 5, displayOrder: 6 },
  { id: "e4", name: "East Four", division: "East", wins: 5, losses: 9, pointsFor: 1200, divisionWins: 3, divisionLosses: 5, displayOrder: 7 },
  { id: "w4", name: "West Four", division: "West", wins: 4, losses: 10, pointsFor: 1150, divisionWins: 2, divisionLosses: 6, displayOrder: 8 },
  { id: "e5", name: "East Five", division: "East", wins: 3, losses: 11, pointsFor: 1100, divisionWins: 2, divisionLosses: 6, displayOrder: 9 },
  { id: "w5", name: "West Five", division: "West", wins: 2, losses: 12, pointsFor: 1050, divisionWins: 1, divisionLosses: 7, displayOrder: 10 },
];
const picture = computePlayoffPicture(teams, []);
const game = (week: number, home: string, away: string, homeScore: number, awayScore: number, state = "final") => ({ home_franchise_id: home, away_franchise_id: away, home_score: homeScore, away_score: awayScore, result_state: state, week: { week_number: week } });

describe("nextPostseasonRound", () => {
  const wildCard = [
    game(15, "e2", "w3", 90, 101), // 6 seed wins
    game(15, "w2", "e3", 120, 110), // 4 seed wins
    game(15, "e4", "w5", 95, 80),   // toilet: 7 wins
    game(15, "w4", "e5", 70, 90),   // toilet: 9 wins
  ];

  it("after the last regular-season week: the wild card games and the toilet bowl from the seeding, higher seed home", () => {
    const next = nextPostseasonRound(picture, [], 14, 14)!;
    expect(next.weekNumber).toBe(15);
    expect(next.pairings).toEqual([
      { homeFranchiseId: "e2", awayFranchiseId: "w3", kind: "wild_card" },
      { homeFranchiseId: "w2", awayFranchiseId: "e3", kind: "wild_card" },
      { homeFranchiseId: "e4", awayFranchiseId: "w5", kind: "toilet_bowl" },
      { homeFranchiseId: "w4", awayFranchiseId: "e5", kind: "toilet_bowl" },
    ]);
  });

  it("after the wild card week: 1 seed v lowest survivor, 2 seed v the other, toilet bowl winners meet, higher seed home", () => {
    const next = nextPostseasonRound(picture, wildCard, 14, 15)!;
    expect(next.weekNumber).toBe(16);
    expect(next.pairings).toEqual([
      { homeFranchiseId: "e1", awayFranchiseId: "w3", kind: "semifinal" },
      { homeFranchiseId: "w1", awayFranchiseId: "w2", kind: "semifinal" },
      { homeFranchiseId: "e4", awayFranchiseId: "e5", kind: "toilet_bowl_final" },
    ]);
  });

  it("waits until both wild card games are final", () => {
    const partial = wildCard.map((g, i) => (i === 1 ? { ...g, result_state: "live" } : g));
    expect(nextPostseasonRound(picture, partial, 14, 15)).toBeNull();
  });

  it("still schedules the semifinals when there is no toilet bowl", () => {
    const next = nextPostseasonRound(picture, wildCard.slice(0, 2), 14, 15)!;
    expect(next.pairings.map(p => p.kind)).toEqual(["semifinal", "semifinal"]);
  });

  it("after the semifinals: the championship only, no third place game, toilet bowl over", () => {
    const semis = [...wildCard, game(16, "e1", "w3", 100, 90), game(16, "w1", "w2", 80, 99), game(16, "e4", "e5", 50, 60)];
    const next = nextPostseasonRound(picture, semis, 14, 16)!;
    expect(next.weekNumber).toBe(17);
    expect(next.pairings).toEqual([{ homeFranchiseId: "e1", awayFranchiseId: "w2", kind: "championship" }]);
  });

  it("after the championship, and after an earlier regular-season week: nothing", () => {
    const all = [...wildCard, game(16, "e1", "w3", 100, 90), game(16, "w1", "w2", 80, 99), game(17, "e1", "w2", 130, 120)];
    expect(nextPostseasonRound(picture, all, 14, 17)).toBeNull();
    expect(nextPostseasonRound(picture, all, 14, 13)).toBeNull();
  });
});

describe("computeSeasonRecords", () => {
  it("adds wins, losses, points and division records from final games, with the tiebreak winner for a level score", () => {
    const franchises = [{ id: "a", division_name: "East" }, { id: "b", division_name: "East" }, { id: "c", division_name: "West" }];
    const records = computeSeasonRecords(franchises, [
      { home_franchise_id: "a", away_franchise_id: "b", home_score: 100, away_score: 90 },
      { home_franchise_id: "a", away_franchise_id: "c", home_score: 88.5, away_score: 88.5, tiebreak_winner_franchise_id: "c" },
    ]);
    expect(records.get("a")).toEqual({ wins: 1, losses: 1, pointsFor: 188.5, pointsAgainst: 178.5, divisionWins: 1, divisionLosses: 0 });
    expect(records.get("b")).toEqual({ wins: 0, losses: 1, pointsFor: 90, pointsAgainst: 100, divisionWins: 0, divisionLosses: 1 });
    expect(records.get("c")).toEqual({ wins: 1, losses: 0, pointsFor: 88.5, pointsAgainst: 88.5, divisionWins: 0, divisionLosses: 0 });
  });
});
