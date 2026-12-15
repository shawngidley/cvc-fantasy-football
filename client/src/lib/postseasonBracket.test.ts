import { describe, expect, it } from "vitest";
import { computePlayoffPicture, type SeedingTeam } from "@shared/playoffSeeding";
import { buildPostseasonBracket, postseasonByeTeams, postseasonGameLabel } from "@shared/postseasonBracket";
import { buildPlayoffPicture } from "./playoffPicture";

// Ten teams, records chosen so the seeding needs no tiebreaks: East 1..5, West 6..10.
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

describe("buildPostseasonBracket", () => {
  it("seeds 1 through 10 as expected for the fixture", () => {
    expect(picture.seeds.map(s => `${s.seed}:${s.id}`)).toEqual(["1:e1", "2:w1", "3:e2", "4:w2", "5:e3", "6:w3", "7:e4", "8:w4", "9:e5", "10:w5"]);
  });

  it("shows placeholders from the seeding before any postseason game exists", () => {
    const bracket = buildPostseasonBracket(picture, [], 14);
    expect(bracket.wildCardWeek).toBe("Week 15");
    expect([bracket.wildCardA.first.name, bracket.wildCardA.second.name]).toEqual(["East Two", "West Three"]);
    expect([bracket.wildCardB.first.name, bracket.wildCardB.second.name]).toEqual(["West Two", "East Three"]);
    expect(bracket.semifinalA.first.name).toBe("East One (bye)");
    expect(bracket.semifinalA.second.name).toBe("Lowest remaining seed");
    expect([bracket.toiletA.first.seed, bracket.toiletA.second.seed]).toEqual([7, 10]);
    expect([bracket.toiletB.first.seed, bracket.toiletB.second.seed]).toEqual([8, 9]);
    expect(bracket.champion).toBeNull();
    expect(bracket.toiletWinner).toBeNull();
  });

  it("sorts week 15 games into bracket and toilet bowl by seed, and re-seeds the semifinals from the winners", () => {
    const week15 = [
      game(15, "w3", "e2", 101.2, 99.8), // 6 seed upsets the 3
      game(15, "w2", "e3", 120, 110),    // 4 beats 5
      game(15, "w5", "e4", 80, 95),      // toilet: 7 beats 10
      game(15, "e5", "w4", 90, 70),      // toilet: 9 beats 8
    ];
    const bracket = buildPostseasonBracket(picture, week15, 14);
    expect(bracket.wildCardA.first.name).toBe("East Two");
    expect(bracket.wildCardA.second.winner).toBe(true);
    expect(bracket.wildCardA.state).toBe("final");
    // 1 seed plays the lowest surviving seed (6), 2 seed plays the 4.
    expect(bracket.semifinalA.second.name).toBe("West Three");
    expect(bracket.semifinalB.second.name).toBe("West Two");
    expect(bracket.toiletA.first.name).toBe("East Four");
    expect(bracket.toiletA.first.winner).toBe(true);
    expect([bracket.toiletFinal.first.name, bracket.toiletFinal.second.name]).toEqual(["East Four", "East Five"]);
  });

  it("names the champion and the free lunch once the finals are final", () => {
    const games = [
      game(15, "e2", "w3", 100, 90), game(15, "w2", "e3", 100, 90), game(15, "e4", "w5", 100, 90), game(15, "w4", "e5", 100, 90),
      game(16, "e1", "e3", 100, 90), game(16, "w1", "w2", 90, 100), game(16, "e4", "w4", 88, 91),
      game(17, "e1", "w2", 130.5, 128.2),
    ];
    const bracket = buildPostseasonBracket(picture, games, 14);
    expect(bracket.champion).toBe("East One");
    expect(bracket.championship.second.name).toBe("West Two");
    expect(bracket.toiletWinner).toBe("West Four");
  });

  it("ignores a live or upcoming game's score when naming winners", () => {
    const bracket = buildPostseasonBracket(picture, [game(15, "e2", "w3", 50, 10, "live")], 14);
    expect(bracket.wildCardA.state).toBe("live");
    expect(bracket.wildCardA.first.winner).toBe(false);
    expect(bracket.semifinalA.second.name).toBe("Lowest remaining seed");
  });
});

describe("buildPlayoffPicture", () => {
  const franchise = (t: SeedingTeam) => ({ id: t.id, name: t.name, division_name: t.division, wins: t.wins, losses: t.losses, pointsFor: t.pointsFor, divisionRecord: `${t.divisionWins}–${t.divisionLosses}`, display_order: t.displayOrder });
  const base = { season: { regular_season_weeks: 14 }, franchises: teams.map(franchise) };
  const weekOf = (n: number, state: string) => Array.from({ length: 5 }, (_, i) => ({ home_franchise_id: teams[i * 2].id, away_franchise_id: teams[i * 2 + 1].id, home_score: 100, away_score: 90, result_state: state, week: { week_number: n } }));

  it("counts a week as final only when every game in it is final", () => {
    const thirteenDone = Array.from({ length: 13 }, (_, i) => weekOf(i + 1, "final")).flat();
    const week14 = weekOf(14, "final"); week14[4] = { ...week14[4], result_state: "live" };
    const built = buildPlayoffPicture({ ...base, matchups: [...thirteenDone, ...week14] })!;
    expect(built.finalWeeks).toBe(13);
    expect(built.seasonOver).toBe(false);
  });

  it("never lets a playoff result reseed two teams that finished tied", () => {
    // East Two and West Three both 9-5 and never met in the regular season (weekOf
    // pairs e2 with w2 and e3 with w3), so the cross-division tie goes to points
    // scored and East Two is the 3 seed. A Week 15 win by West Three would flip that
    // on head-to-head if the guard let the game count.
    const tied = teams.map(t => (t.id === "w3" ? { ...t, wins: 9, losses: 5 } : t));
    const franchises = tied.map(franchise);
    const allRegular = Array.from({ length: 14 }, (_, i) => weekOf(i + 1, "final")).flat();
    const upset = { home_franchise_id: "w3", away_franchise_id: "e2", home_score: 120, away_score: 80, result_state: "final", week: { week_number: 15 } };
    const before = buildPlayoffPicture({ ...base, franchises, matchups: allRegular })!;
    const after = buildPlayoffPicture({ ...base, franchises, matchups: [...allRegular, upset] })!;
    expect(before.bySeedId.get("e2")?.seed).toBe(3);
    expect(before.bySeedId.get("w3")?.seed).toBe(4);
    expect(after.bySeedId.get("e2")?.seed).toBe(3);
    expect(after.bySeedId.get("w3")?.seed).toBe(4);
    expect(after.bySeedId.get("w3")?.tiebreak ?? "").not.toContain("head-to-head");
  });

  it("does not count playoff weeks toward the regular season or its seeding games", () => {
    const allRegular = Array.from({ length: 14 }, (_, i) => weekOf(i + 1, "final")).flat();
    // An upset in the wild card round must not reseed: the 6 seed beating the 3 seed stays the 6 seed.
    const playoff = [{ home_franchise_id: "w3", away_franchise_id: "e2", home_score: 120, away_score: 80, result_state: "final", week: { week_number: 15 } }];
    const built = buildPlayoffPicture({ ...base, matchups: [...allRegular, ...playoff] })!;
    expect(built.finalWeeks).toBe(14);
    expect(built.seasonOver).toBe(true);
    expect(built.bySeedId.get("w3")?.seed).toBe(6);
    expect(built.bySeedId.get("e2")?.seed).toBe(3);
  });
});

describe("postseason labels for the standings cards", () => {
  it("names each game by week and by who is in it, and nothing in the regular season", () => {
    expect(postseasonGameLabel(game(14, "e2", "w3", 0, 0, "upcoming"), picture, 14)).toBeNull();
    expect(postseasonGameLabel(game(15, "e2", "w3", 0, 0, "upcoming"), picture, 14)).toBe("Wild Card");
    expect(postseasonGameLabel(game(15, "e4", "w5", 0, 0, "upcoming"), picture, 14)).toBe("Toilet Bowl");
    expect(postseasonGameLabel(game(16, "e1", "w3", 0, 0, "upcoming"), picture, 14)).toBe("Semifinal");
    expect(postseasonGameLabel(game(16, "e4", "w4", 0, 0, "upcoming"), picture, 14)).toBe("Toilet Bowl Final");
    expect(postseasonGameLabel(game(17, "e1", "w1", 0, 0, "upcoming"), picture, 14)).toBe("Championship");
  });

  it("lists the two bye teams in the wild card week only", () => {
    const week15 = [game(15, "e2", "w3", 0, 0, "upcoming"), game(15, "w2", "e3", 0, 0, "upcoming"), game(15, "e4", "w5", 0, 0, "upcoming"), game(15, "w4", "e5", 0, 0, "upcoming")];
    expect(postseasonByeTeams(15, week15, picture, 14)).toEqual(["East One", "West One"]);
    expect(postseasonByeTeams(16, week15, picture, 14)).toEqual([]);
    expect(postseasonByeTeams(14, week15, picture, 14)).toEqual([]);
  });
});
