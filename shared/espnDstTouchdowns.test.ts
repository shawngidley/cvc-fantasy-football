import { describe, expect, it } from "vitest";
import { applyDstTouchdownsToDefense, classifyEspnScoringPlay, isTouchdownScore, parseEspnDstTouchdowns } from "./espnDstTouchdowns";
import { calculateCvcFantasyPoints } from "./cvcScoring";

const dstRules = [
  { stat_key: "sack", value: 2, applies_to_positions: ["DST"] },
  { stat_key: "defensive_interception", value: 2, applies_to_positions: ["DST"] },
  { stat_key: "fumble_recovery", value: 2, applies_to_positions: ["DST"] },
  { stat_key: "defensive_touchdown", value: 6, applies_to_positions: ["DST"] },
  { stat_key: "safety", value: 5, applies_to_positions: ["DST"] },
  { stat_key: "points_allowed_0", value: 15, applies_to_positions: ["DST"] },
  { stat_key: "points_allowed_1_6", value: 10, applies_to_positions: ["DST"] },
  { stat_key: "points_allowed_7_13", value: 5, applies_to_positions: ["DST"] },
  { stat_key: "points_allowed_14_20", value: 3, applies_to_positions: ["DST"] },
];

const teams = (home: string, away: string) => ({ boxscore: { teams: [{ team: { abbreviation: away } }, { team: { abbreviation: home } }] } });

// MIN 28, ATL 14 on 2026-11-29: one kickoff return TD for Minnesota, nothing else defensive.
const vikingsFalcons = {
  ...teams("MIN", "ATL"),
  scoringPlays: [
    { id: "1", type: { text: "Kickoff Return Touchdown" }, text: "J.Moody kicks 64 yards from ATL 35 to the MIN 1. M.Price returns the kickoff for 99 yards, TOUCHDOWN.", team: { abbreviation: "MIN" } },
    { id: "2", type: { text: "Passing Touchdown" }, text: "K.Cousins pass short left complete to T.Hockenson for 19 yards, TOUCHDOWN.", team: { abbreviation: "MIN" } },
    { id: "3", type: { text: "Rushing Touchdown" }, text: "B.Robinson rushed left end for 3 yards, TOUCHDOWN.", team: { abbreviation: "ATL" } },
    { id: "4", type: { text: "Rushing Touchdown" }, text: "A.Jones rushed up the middle for 1 yard, TOUCHDOWN.", team: { abbreviation: "MIN" } },
    { id: "5", type: { text: "Extra Point Good" }, text: "W.Reichard extra point is GOOD.", team: { abbreviation: "MIN" } },
  ],
};

describe("D/ST touchdowns from ESPN scoring plays replace Tank01's count", () => {
  it("the WRC case: Tank01 says 2 and 1 for a single kickoff return; ESPN says 1; the defense scores 6 for it, not 12", () => {
    const tank01 = { teamAbv: "MIN", defensiveOrSpecialTeamsTds: "2", defTD: "1", sacks: "3", defensiveInterceptions: "3", fumblesRecovered: "1", safeties: "0", ptsAllowed: "14" };
    expect(calculateCvcFantasyPoints({ Defense: tank01 } as any, "DST", dstRules)).toBe(29); // what the site showed
    const counts = parseEspnDstTouchdowns(vikingsFalcons)!;
    expect(counts.get("MIN")).toBe(1);
    expect(counts.get("ATL")).toBe(0);
    const fixed = applyDstTouchdownsToDefense(tank01, counts.get("MIN"));
    expect(calculateCvcFantasyPoints({ Defense: fixed } as any, "DST", dstRules)).toBe(23);
  });

  it("also corrects the other direction: Tank01 says 0 for a kickoff return ESPN saw (Baltimore, 2026-11-22)", () => {
    const tank01 = { teamAbv: "BAL", defTD: "0", sacks: "3", defensiveInterceptions: "1", safeties: "1", fumblesRecovered: "0", ptsAllowed: "35" };
    const summary = { ...teams("CAR", "BAL"), scoringPlays: [{ id: "9", type: { text: "Kickoff Return Touchdown" }, text: "Devontez Walker 86 Yd Kickoff Return (Riley Patterson Kick)", team: { abbreviation: "BAL" } }] };
    const fixed = applyDstTouchdownsToDefense(tank01, parseEspnDstTouchdowns(summary)!.get("BAL"));
    expect(calculateCvcFantasyPoints({ Defense: fixed } as any, "DST", dstRules)).toBe(19);
  });

  it("classifies by play text, not by the type name: a sack-fumble recovered for a score counts even when the type never says touchdown", () => {
    const play = { type: { text: "Sack Opp Fumble Recovery" }, text: "A.Rodgers sacked at PIT 19 for -11 yards (C.Barmore). A.Rodgers FUMBLES, forced by C.Barmore. Fumble RECOVERED by NE-E.Ponder at PIT 19. TOUCHDOWN.", team: { abbreviation: "NE" } };
    expect(classifyEspnScoringPlay(play)).toBe("fumble");
    expect(classifyEspnScoringPlay({ type: { text: "Interception Return Touchdown" }, text: "C.Rush pass short right INTERCEPTED by T.Watt at ATL 35. TOUCHDOWN.", team: { abbreviation: "PIT" } })).toBe("interception");
    expect(classifyEspnScoringPlay({ text: "R.Dixon punts 41 yards to MIN 14. M.Price returned punt from the MIN 14. TOUCHDOWN.", team: { abbreviation: "MIN" } })).toBe("kick_return");
    expect(classifyEspnScoringPlay({ text: "J.Smith punt is BLOCKED by K.Jones, recovered by KC-T.Hill at the 5. TOUCHDOWN.", team: { abbreviation: "KC" } })).toBe("blocked_kick");
  });

  it("a blocked extra point in the trailing parenthetical does not make an offensive touchdown a D/ST score", () => {
    // ESPN writes the conversion result in parentheses. It says nothing about who scored
    // the touchdown, so "Kick blocked" there must not read as a blocked-kick return.
    expect(classifyEspnScoringPlay({ type: { text: "Passing Touchdown" }, text: "Jalen Coker 8 Yd pass from Bryce Young (Ryan Fitzgerald Kick blocked)" })).toBe("offensive");
    expect(classifyEspnScoringPlay({ type: { text: "Passing Touchdown" }, text: "Jalen Coker 8 Yd pass from Bryce Young (Ryan Fitzgerald PAT blocked)" })).toBe("offensive");
    expect(classifyEspnScoringPlay({ type: { text: "Rushing Touchdown" }, text: "Jacory Croskey-Merritt 1 Yd Rush (Drew Stevens kick blocked)" })).toBe("offensive");
    expect(classifyEspnScoringPlay({ type: { text: "Rushing Touchdown" }, text: "Saquon Barkley 5 Yd Rush (Jake Elliott extra point blocked)" })).toBe("offensive");
  });

  it("a real blocked-punt return is still a blocked kick, and a return whose PAT was blocked is still a return", () => {
    // Both of 2026's genuine blocked-punt touchdowns, verbatim from ESPN.
    expect(classifyEspnScoringPlay({ type: { text: "Blocked Punt Touchdown" }, text: "Oluwafemi Oladejo 14 Yd return of blocked punt (J.Slye kick)" })).toBe("blocked_kick");
    expect(classifyEspnScoringPlay({ type: { text: "Blocked Punt Touchdown" }, text: "Kenny Moore II 3 Yd return of blocked punt. (Jake Elliott Kick)" })).toBe("blocked_kick");
    expect(classifyEspnScoringPlay({ type: { text: "Kickoff Return Touchdown" }, text: "Dylan Laube 95 Yd Kickoff Return (Matt Gay PAT blocked)" })).toBe("kick_return");
  });

  it("an end zone fumble recovery with no return goes by who had the ball", () => {
    const text = "J.Hurts FUMBLES at the PHI 2. Fumble RECOVERED by PHI-L.Johnson in the end zone. TOUCHDOWN.";
    expect(classifyEspnScoringPlay({ text, team: { abbreviation: "PHI" } }, "PHI")).toBe("offensive");
    expect(classifyEspnScoringPlay({ type: { text: "Fumble Recovery (Own)" }, text, team: { abbreviation: "PHI" } })).toBe("offensive");
    const defensive = "J.Hurts FUMBLES at the PHI 2, forced by M.Parsons. Fumble RECOVERED by DAL-M.Parsons in the end zone. TOUCHDOWN.";
    expect(classifyEspnScoringPlay({ text: defensive, team: { abbreviation: "DAL" } }, "PHI")).toBe("fumble");
  });

  it("ignores passing and rushing touchdowns, field goals and extra points", () => {
    const counts = parseEspnDstTouchdowns({ ...teams("MIN", "ATL"), scoringPlays: vikingsFalcons.scoringPlays.filter(play => play.id !== "1") })!;
    expect(counts.get("MIN")).toBe(0);
    expect(counts.get("ATL")).toBe(0);
  });

  it("returns null when ESPN gave no scoring-plays list, and the line is then left exactly as Tank01 sent it", () => {
    expect(parseEspnDstTouchdowns({ boxscore: {} })).toBeNull();
    expect(parseEspnDstTouchdowns({ scoringPlays: "nope" })).toBeNull();
    const tank01 = { defTD: "1", defensiveOrSpecialTeamsTds: "2", sacks: "3" };
    expect(applyDstTouchdownsToDefense(tank01, null)).toBe(tank01);
    expect(applyDstTouchdownsToDefense(tank01, undefined)).toBe(tank01);
  });

  it("applying twice gives the same answer as applying once, and keeps Tank01's original values for auditing", () => {
    const tank01 = { defTD: "1", defensiveOrSpecialTeamsTds: "2" };
    const once = applyDstTouchdownsToDefense(tank01, 1);
    const twice = applyDstTouchdownsToDefense(once, 1);
    expect(twice).toMatchObject({ defTD: 1, defensiveOrSpecialTeamsTds: 1, defTDProvider: "1", defensiveOrSpecialTeamsTdsProvider: "2" });
  });

  it("writes an explicit zero for the other team in the game, so an inflated Tank01 count with no real touchdown is cleared", () => {
    const counts = parseEspnDstTouchdowns(vikingsFalcons)!;
    const fixed = applyDstTouchdownsToDefense({ defTD: "1", defensiveOrSpecialTeamsTds: "1" }, counts.get("ATL"));
    expect(fixed.defTD).toBe(0);
  });
});

describe("a touchdown is recognised without the word 'touchdown' in the play (2026-11-29 misses)", () => {
  it("Washington's fumbled-kickoff recovery and Pittsburgh's end zone sack-fumble recovery count, from ESPN's short text and types", () => {
    const washington = {
      boxscore: { teams: [{ team: { abbreviation: "WSH" } }, { team: { abbreviation: "ARI" } }] },
      scoringPlays: [
        { id: "1", type: { text: "Rushing Touchdown" }, scoringType: { name: "touchdown" }, text: "Jacory Croskey-Merritt 5 Yd Rush (Drew Stevens Kick)", team: { abbreviation: "WSH" } },
        { id: "2", type: { text: "Fumble Recovery (Opp)" }, scoringType: { name: "touchdown" }, text: "Jordan Magee 24 Yd Fumble Recovery (Drew Stevens Kick)", team: { abbreviation: "WSH" } },
        { id: "3", type: { text: "Field Goal Good" }, scoringType: { name: "field-goal" }, text: "Drew Stevens 52 Yd Field Goal", team: { abbreviation: "WSH" } },
        { id: "4", type: { text: "Passing Touchdown" }, scoringType: { name: "touchdown" }, text: "Trey McBride 6 Yd pass from Kedon Slovis (Chad Ryland Kick)", team: { abbreviation: "ARI" } },
      ],
    };
    expect(parseEspnDstTouchdowns(washington)!.get("WSH")).toBe(1);
    expect(parseEspnDstTouchdowns(washington)!.get("ARI")).toBe(0);

    const pittsburgh = {
      boxscore: { teams: [{ team: { abbreviation: "DEN" } }, { team: { abbreviation: "PIT" } }] },
      scoringPlays: [
        { id: "1", type: { text: "Sack Opp Fumble Recovery" }, text: "T.J. Watt 0 Yd Fumble Recovery (Chris Boswell Kick)", team: { abbreviation: "PIT" } },
        { id: "2", type: { text: "Passing Touchdown" }, text: "DK Metcalf 22 Yd pass from Mason Rudolph (Chris Boswell Kick)", team: { abbreviation: "PIT" } },
        { id: "3", type: { text: "Safety" }, text: "Jaylen Warren Tackled in End Zone for Safety", team: { abbreviation: "DEN" } },
        { id: "4", type: { text: "Field Goal Good" }, text: "Wil Lutz 44 Yd Field Goal", team: { abbreviation: "DEN" } },
        { id: "5", type: { text: "Interception Return Touchdown" }, text: "Jalen Ramsey 36 Yd Interception Return (Chris Boswell Kick)", team: { abbreviation: "PIT" } },
        { id: "6", type: { text: "Extra Point Good" }, text: "Chris Boswell Kick", team: { abbreviation: "PIT" } },
      ],
    };
    expect(parseEspnDstTouchdowns(pittsburgh)!.get("PIT")).toBe(2);
    expect(parseEspnDstTouchdowns(pittsburgh)!.get("DEN")).toBe(0);
  });

  it("still ignores field goals, extra points, conversions and safeties without a scoringType", () => {
    for (const text of ["Wil Lutz 44 Yd Field Goal", "Chris Boswell Kick", "Two-Point Conversion: Pass", "Jaylen Warren Tackled in End Zone for Safety", "Drew Stevens PAT"]) {
      expect(isTouchdownScore({ text, team: { abbreviation: "PIT" } })).toBe(false);
    }
    expect(isTouchdownScore({ text: "Kyle Dugger 14 Yd return of blocked field goal (Jake Elliott Kick)", team: { abbreviation: "NE" } })).toBe(true);
  });
});
