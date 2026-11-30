/**
 * D/ST touchdowns per team, counted from ESPN's scoring plays.
 *
 * Why ESPN and not Tank01: Tank01's D/ST box-score block carries `defTD` and sometimes
 * `defensiveOrSpecialTeamsTds`, and neither is reliable. WRC saw Tank01 report 2 and 1
 * for a single kickoff return touchdown; CVC saw a punt return counted in Week 3 but a
 * kickoff return not counted in Week 11. Anything that trusts those numbers (reading
 * either field, or adding ESPN's return touchdowns on top of one of them, which is
 * what this module's predecessor did) can score a touchdown twice or not at all.
 *
 * So when ESPN gives a scoring-plays list for a game, its count REPLACES Tank01's for
 * both teams in that game, zero included. When ESPN gives no list, Tank01's line is
 * left exactly as it was: null here means "no answer", never zero.
 *
 * A touchdown counts for D/ST when it is not an offensive pass or rush. Plays are
 * classified by their text (interception return, fumble return or recovery, kickoff or
 * punt return, blocked kick), not by whether the type name says "touchdown", because
 * real defensive scores show up with types like "Sack Opp Fumble Recovery". An end zone
 * fumble recovery with no return is settled by which team had the ball: a team
 * recovering its own fumble in the end zone scored an offensive touchdown.
 */

export type EspnScoringPlay = {
  id?: string | number;
  type?: { text?: string; abbreviation?: string };
  text?: string;
  team?: { id?: string | number; abbreviation?: string };
  scoringType?: { name?: string; displayName?: string };
};

export type EspnDstTouchdownClass = "interception" | "fumble" | "kick_return" | "blocked_kick" | "other_defensive" | "offensive" | "not_a_touchdown";

const TEAM_PREFIX = /\b([A-Z]{2,4})-[A-Z]/; // "NE-E.Ponder", "KC-T.Hill"

/** Whether a scoring play is a touchdown at all. ESPN's short play text never says
 * "touchdown" ("T.J. Watt 0 Yd Fumble Recovery (Chris Boswell Kick)"), and the type
 * name often doesn't either ("Fumble Recovery (Opp)", "Sack Opp Fumble Recovery"), so
 * requiring the word dropped real defensive scores: Washington's and Pittsburgh's
 * recoveries on 2026-11-27 and 11-29 were counted as 0. ESPN's scoringType.name is
 * the reliable signal when present; otherwise a scoring play counts as a touchdown
 * unless its text says it was a field goal, extra point, conversion or safety. */
export function isTouchdownScore(play: EspnScoringPlay): boolean {
  const scoringType = (play.scoringType?.name ?? play.scoringType?.displayName ?? "").toLowerCase();
  if (scoringType) return scoringType.includes("touchdown") || scoringType === "td";
  const type = (play.type?.text ?? "").toLowerCase();
  const text = (play.text ?? "").toLowerCase();
  if (/\btouchdown\b/.test(text) || /\btd\b/.test(text) || type.includes("touchdown")) return true;
  // Everything a scoring play can be other than a touchdown, judged on the text
  // outside any trailing conversion note.
  const outsideParens = text.replace(/\([^)]*\)/g, " ");
  // A return or recovery that is listed as a scoring play is a touchdown, even when
  // it was a blocked field goal brought back ("return of blocked field goal").
  if (/\breturn|recover/.test(outsideParens)) return true;
  const nonTouchdown = /field goal|\bfg\b|extra point|\bpat\b|\bkick\b|two.point|2.pt|conversion|safety/;
  if (nonTouchdown.test(outsideParens) || nonTouchdown.test(type)) return false;
  return true;
}

/** Classifies one scoring play. `possessionTeam` (the offense on that play, when the
 * caller knows it) decides a fumble recovered in the end zone with no return. */
export function classifyEspnScoringPlay(play: EspnScoringPlay, possessionTeam?: string | null): EspnDstTouchdownClass {
  const type = (play.type?.text ?? "").toLowerCase();
  const text = (play.text ?? "").toLowerCase();
  const scoringTeam = (play.team?.abbreviation ?? "").toUpperCase();
  if (!isTouchdownScore(play)) return "not_a_touchdown";

  // A conversion note lives in a trailing parenthetical -- "(Ryan Fitzgerald Kick
  // blocked)", "(J.Slye kick)", "(Drew Stevens PAT Failed)" -- and says nothing about
  // who scored the touchdown. So only text OUTSIDE the parentheses decides whether a
  // blocked kick was the scoring play; a real blocked-punt return reads "14 Yd return
  // of blocked punt" out there, while a passing touchdown whose extra point happened to
  // be blocked has nothing. Without this, "8 Yd pass from Bryce Young (Ryan Fitzgerald
  // Kick blocked)" counted as a 6-point D/ST score.
  const outsideParens = text.replace(/\([^)]*\)/g, " ");
  if (/intercept/.test(text)) return "interception";
  if (/kickoff|kick return|returns? the kick|punt/.test(text) && !/blocked/.test(outsideParens)) return "kick_return";
  if (/blocked/.test(outsideParens) && /(punt|field goal|kick|fg)/.test(outsideParens)) return "blocked_kick";
  if (/fumble/.test(text)) {
    // Who recovered it, from "RECOVERED by NE-E.Ponder". If the recovering team is the
    // one that had the ball, it's an offensive score (own fumble recovered in the end
    // zone or advanced). ESPN's type also says so ("Fumble Recovery (Own)").
    if (/\(own\)/.test(type)) return "offensive";
    const recoveredBy = (play.text ?? "").match(/recovered by\s+([A-Z]{2,4})-/i)?.[1]?.toUpperCase();
    const recoverer = recoveredBy ?? (TEAM_PREFIX.exec(play.text ?? "")?.[1] ?? scoringTeam);
    if (possessionTeam && recoverer && recoverer === possessionTeam.toUpperCase()) return "offensive";
    if (/own fumble|recovers own|own recovery/.test(text)) return "offensive";
    return "fumble";
  }
  // Plain offensive scores: a completed pass or a run. Anything else that reached the
  // end zone and is not one of those is a defensive or special-teams score.
  if (/\bpass\b|\bcatch\b|\breception\b|\bcomplete\b/.test(text) || /passing/.test(type)) return "offensive";
  if (/\brush|\bran\b|\bruns\b|\bscramble|\bsneak|\bkneel/.test(text) || /rushing/.test(type)) return "offensive";
  return "other_defensive";
}

export function isDstTouchdownClass(kind: EspnDstTouchdownClass): boolean {
  return kind === "interception" || kind === "fumble" || kind === "kick_return" || kind === "blocked_kick" || kind === "other_defensive";
}

/** The two team abbreviations in an ESPN summary, so a team with zero D/ST touchdowns
 * still gets an explicit 0 (that is how an inflated Tank01 count gets corrected). */
export function espnSummaryTeams(summary: unknown): string[] {
  const root = summary as { boxscore?: { teams?: Array<{ team?: { abbreviation?: string } }> }; header?: { competitions?: Array<{ competitors?: Array<{ team?: { abbreviation?: string } }> }> } };
  const fromBox = (root.boxscore?.teams ?? []).map(entry => (entry.team?.abbreviation ?? "").toUpperCase()).filter(Boolean);
  if (fromBox.length) return Array.from(new Set(fromBox));
  const fromHeader = (root.header?.competitions?.[0]?.competitors ?? []).map(entry => (entry.team?.abbreviation ?? "").toUpperCase()).filter(Boolean);
  return Array.from(new Set(fromHeader));
}

/** D/ST touchdowns per team (ESPN abbreviation, upper case) for one game, or null when
 * the summary carries no scoring-plays list at all. Every team in the game is present
 * in the result, with 0 when it had none. */
export function parseEspnDstTouchdowns(summary: unknown): Map<string, number> | null {
  const root = summary as { scoringPlays?: unknown };
  if (!Array.isArray(root.scoringPlays)) return null;
  const counts = new Map<string, number>();
  for (const team of espnSummaryTeams(summary)) counts.set(team, 0);
  const seen = new Set<string>();
  for (const play of root.scoringPlays as EspnScoringPlay[]) {
    const kind = classifyEspnScoringPlay(play);
    if (!isDstTouchdownClass(kind)) continue;
    const team = (play.team?.abbreviation ?? "").trim().toUpperCase();
    if (!team) continue;
    const key = play.id !== undefined && play.id !== null && String(play.id) !== "" ? String(play.id) : `${team}|${play.text ?? ""}|${seen.size}`;
    if (seen.has(key)) continue;
    seen.add(key);
    counts.set(team, (counts.get(team) ?? 0) + 1);
  }
  return counts;
}

/** Writes ESPN's count into both fields the scorer might read, keeping Tank01's own
 * values aside for anyone auditing a line. Safe to apply repeatedly: it sets, never
 * adds. A null count (ESPN did not answer) leaves the line untouched. */
export function applyDstTouchdownsToDefense(existingDefense: Record<string, unknown>, espnCount: number | null | undefined): Record<string, unknown> {
  if (espnCount === null || espnCount === undefined) return existingDefense;
  const next: Record<string, unknown> = { ...existingDefense };
  if (!("defTDProvider" in next)) next.defTDProvider = existingDefense.defTD ?? null;
  if (!("defensiveOrSpecialTeamsTdsProvider" in next)) next.defensiveOrSpecialTeamsTdsProvider = existingDefense.defensiveOrSpecialTeamsTds ?? null;
  next.defTD = espnCount;
  next.defensiveOrSpecialTeamsTds = espnCount;
  return next;
}
