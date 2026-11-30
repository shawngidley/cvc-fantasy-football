/**
 * CVC playoff seeding, NFL style. Commissioner call, Nov 30 2026.
 *
 * Six teams make it: the two division winners take seeds 1 and 2 and a first-round
 * bye; the four best remaining records are the wild cards, seeds 3 through 6.
 *
 * Ties are broken the NFL way, "in division first":
 *
 *   Divisional ties (teams in the same division)
 *     1. Head-to-head
 *     2. Division record
 *     3. Points scored
 *   Cross-division ties
 *     1. Head-to-head
 *     2. Points scored
 *
 * Group handling follows the NFL procedure. For three or more teams, head-to-head
 * applies only when one team beat every other team in the group (it wins) or lost to
 * every other team (it is eliminated); otherwise the step is skipped. Whenever a step
 * separates the group without producing a single winner, the survivors restart at
 * step 1. For a wild-card tie that includes two or more teams from one division, the
 * divisional procedure first picks that division's best; only one team per division
 * then competes cross-division for the spot. After a spot is filled, the remaining
 * tied teams restart from the beginning.
 *
 * If every step is exhausted the tie is unresolved and reported as such (the
 * commissioner settles it); the order shown then falls back to franchise display
 * order so the page stays deterministic.
 */

import { matchupWinner } from "./matchupTiebreak";

export const PLAYOFF_TEAMS = 6;
export const BYE_SEEDS = 2;

export type SeedingTeam = {
  id: string;
  name: string;
  division: string;
  wins: number;
  losses: number;
  pointsFor: number;
  divisionWins: number;
  divisionLosses: number;
  displayOrder: number;
};

export type SeedingGame = { homeId: string; awayId: string; homeScore: number; awayScore: number; tiebreakWinnerId?: string | null };

export type SeededTeam = SeedingTeam & {
  seed: number;
  status: "bye" | "wild_card" | "out";
  divisionWinner: boolean;
  /** How this team was separated from the team(s) it was tied with, if it was. */
  tiebreak: string | null;
  /** True when every tiebreak step was exhausted and the order is a placeholder. */
  unresolved: boolean;
};

export type PlayoffPicture = { seeds: SeededTeam[]; divisionWinners: SeededTeam[]; wildCards: SeededTeam[]; outside: SeededTeam[]; notes: string[] };

const winPct = (team: SeedingTeam) => (team.wins + team.losses === 0 ? 0 : team.wins / (team.wins + team.losses));
const divisionPct = (team: SeedingTeam) => (team.divisionWins + team.divisionLosses === 0 ? 0 : team.divisionWins / (team.divisionWins + team.divisionLosses));

function headToHead(games: SeedingGame[], a: string, b: string): { wins: number; losses: number } {
  let wins = 0, losses = 0;
  for (const game of games) {
    const between = (game.homeId === a && game.awayId === b) || (game.awayId === a && game.homeId === b);
    if (!between) continue;
    // A level score was already put through the top-starter rule upstream.
    const winnerId = matchupWinner({ home_franchise_id: game.homeId, away_franchise_id: game.awayId, home_score: game.homeScore, away_score: game.awayScore, tiebreak_winner_franchise_id: game.tiebreakWinnerId ?? null });
    if (winnerId === a) wins++; else if (winnerId === b) losses++;
  }
  return { wins, losses };
}

type StepResult = { winner?: SeedingTeam; survivors?: SeedingTeam[]; label: string } | null;

/** Head-to-head, NFL style. Two teams: better record between them wins. Three or more:
 * only a sweep (beat everyone) or a reverse sweep (lost to everyone) decides anything. */
function headToHeadStep(group: SeedingTeam[], games: SeedingGame[]): StepResult {
  if (group.length === 2) {
    const [a, b] = group;
    const record = headToHead(games, a.id, b.id);
    if (record.wins > record.losses) return { winner: a, label: `head-to-head (${record.wins}-${record.losses})` };
    if (record.losses > record.wins) return { winner: b, label: `head-to-head (${record.losses}-${record.wins})` };
    return null;
  }
  const recordsAgainstGroup = group.map(team => {
    const others = group.filter(other => other.id !== team.id);
    const records = others.map(other => headToHead(games, team.id, other.id));
    return { team, others, playedAll: records.every(record => record.wins + record.losses > 0), records };
  });
  // A team that beat everyone takes the spot outright. Checked before reverse sweeps so
  // the reason reads as the sweep it was.
  for (const entry of recordsAgainstGroup) {
    if (entry.playedAll && entry.records.every(record => record.wins > 0 && record.losses === 0)) return { winner: entry.team, label: "head-to-head sweep" };
  }
  for (const entry of recordsAgainstGroup) {
    if (entry.playedAll && entry.records.every(record => record.losses > 0 && record.wins === 0)) return { survivors: entry.others, label: "head-to-head (swept)" };
  }
  return null;
}

/** A numeric step: unique best wins; a smaller tied-at-the-top subset survives;
 * otherwise the step is a wash. */
function metricStep(group: SeedingTeam[], metric: (team: SeedingTeam) => number, label: string, format: (team: SeedingTeam) => string): StepResult {
  const best = Math.max(...group.map(metric));
  const top = group.filter(team => metric(team) === best);
  if (top.length === 1) return { winner: top[0], label: `${label} (${format(top[0])})` };
  if (top.length < group.length) return { survivors: top, label };
  return null;
}

const divisionRecordLabel = (team: SeedingTeam) => `${team.divisionWins}-${team.divisionLosses} in division`;
const pointsLabel = (team: SeedingTeam) => `${team.pointsFor.toFixed(2)} points`;

/** Resolves a group of teams with identical records down to one winner, using the
 * divisional or cross-division procedure. Returns the winner and the reason. */
function breakTie(group: SeedingTeam[], games: SeedingGame[], procedure: "division" | "cross"): { winner: SeedingTeam; reason: string | null; unresolved: boolean } {
  let current = group.slice();
  const reasons: string[] = [];
  for (let guard = 0; guard < 20 && current.length > 1; guard++) {
    const steps: Array<() => StepResult> = procedure === "division"
      ? [
          () => headToHeadStep(current, games),
          () => metricStep(current, divisionPct, "division record", divisionRecordLabel),
          () => metricStep(current, team => team.pointsFor, "points scored", pointsLabel),
        ]
      : [
          () => headToHeadStep(current, games),
          () => metricStep(current, team => team.pointsFor, "points scored", pointsLabel),
        ];
    let progressed = false;
    for (const step of steps) {
      const result = step();
      if (!result) continue;
      reasons.push(result.label);
      if (result.winner) return { winner: result.winner, reason: reasons.join(", then "), unresolved: false };
      current = result.survivors!;
      progressed = true;
      break; // restart from step 1 with the survivors
    }
    if (!progressed) break;
  }
  if (current.length === 1) return { winner: current[0], reason: reasons.join(", then ") || null, unresolved: false };
  const fallback = [...current].sort((a, b) => a.displayOrder - b.displayOrder)[0];
  return { winner: fallback, reason: `${reasons.length ? reasons.join(", then ") + ", then " : ""}unresolved: commissioner decides`, unresolved: true };
}

/** Picks the best team from any set (mixed divisions allowed): best record first; a
 * tie at the top is settled in-division first, then cross-division. */
function pickBest(pool: SeedingTeam[], games: SeedingGame[]): { winner: SeedingTeam; reason: string | null; unresolved: boolean } {
  const bestPct = Math.max(...pool.map(winPct));
  const tied = pool.filter(team => winPct(team) === bestPct);
  if (tied.length === 1) return { winner: tied[0], reason: null, unresolved: false };
  const byDivision = new Map<string, SeedingTeam[]>();
  for (const team of tied) byDivision.set(team.division, [...(byDivision.get(team.division) ?? []), team]);
  const divisionSurvivors: SeedingTeam[] = [];
  const divisionReasons = new Map<string, string | null>();
  let unresolved = false;
  for (const [, members] of Array.from(byDivision)) {
    if (members.length === 1) { divisionSurvivors.push(members[0]); continue; }
    const result = breakTie(members, games, "division");
    divisionSurvivors.push(result.winner);
    divisionReasons.set(result.winner.id, result.reason);
    unresolved = unresolved || result.unresolved;
  }
  if (divisionSurvivors.length === 1) {
    return { winner: divisionSurvivors[0], reason: divisionReasons.get(divisionSurvivors[0].id) ?? null, unresolved };
  }
  const cross = breakTie(divisionSurvivors, games, "cross");
  const inDivision = divisionReasons.get(cross.winner.id);
  return { winner: cross.winner, reason: [inDivision, cross.reason].filter(Boolean).join("; then cross-division "), unresolved: unresolved || cross.unresolved };
}

export function computePlayoffPicture(teams: SeedingTeam[], games: SeedingGame[]): PlayoffPicture {
  const notes: string[] = [];
  const seeded: SeededTeam[] = [];
  const divisions = Array.from(new Set(teams.map(team => team.division))).sort();

  // Division winners: best record in each division, divisional tiebreaks.
  const winners: Array<{ team: SeedingTeam; reason: string | null; unresolved: boolean }> = [];
  for (const division of divisions) {
    const members = teams.filter(team => team.division === division);
    if (!members.length) continue;
    const bestPct = Math.max(...members.map(winPct));
    const tied = members.filter(team => winPct(team) === bestPct);
    if (tied.length === 1) { winners.push({ team: tied[0], reason: null, unresolved: false }); continue; }
    const result = breakTie(tied, games, "division");
    winners.push({ team: result.winner, reason: result.reason, unresolved: result.unresolved });
  }
  // Order the division winners for seeds 1 and 2: record, then cross-division tiebreak.
  let remainingWinners = winners.slice();
  let seed = 1;
  while (remainingWinners.length) {
    const pool = remainingWinners.map(entry => entry.team);
    const best = pickBest(pool, games);
    const entry = remainingWinners.find(candidate => candidate.team.id === best.winner.id)!;
    const reason = [entry.reason ? `won division on ${entry.reason}` : null, best.reason ? `seed on ${best.reason}` : null].filter(Boolean).join("; ") || null;
    seeded.push({ ...entry.team, seed, status: seed <= BYE_SEEDS ? "bye" : "wild_card", divisionWinner: true, tiebreak: reason, unresolved: entry.unresolved || best.unresolved });
    remainingWinners = remainingWinners.filter(candidate => candidate.team.id !== best.winner.id);
    seed++;
  }

  // Wild cards, then everyone else, by the same NFL procedure.
  let pool = teams.filter(team => !seeded.some(entry => entry.id === team.id));
  while (pool.length) {
    const best = pickBest(pool, games);
    const status: SeededTeam["status"] = seed <= PLAYOFF_TEAMS ? "wild_card" : "out";
    seeded.push({ ...best.winner, seed, status, divisionWinner: false, tiebreak: best.reason, unresolved: best.unresolved });
    pool = pool.filter(team => team.id !== best.winner.id);
    seed++;
  }

  for (const entry of seeded) if (entry.unresolved) notes.push(`${entry.name}'s seed is a placeholder: every tiebreaker was exhausted, so the commissioner decides.`);
  return {
    seeds: seeded,
    divisionWinners: seeded.filter(entry => entry.divisionWinner),
    wildCards: seeded.filter(entry => entry.status === "wild_card"),
    outside: seeded.filter(entry => entry.status === "out"),
    notes,
  };
}
