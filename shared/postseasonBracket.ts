import { matchupWinner } from "./matchupTiebreak";
import { PLAYOFF_TEAMS, type PlayoffPicture } from "./playoffSeeding";

/**
 * The postseason bracket drawn from the real matchup rows, with seeding as the
 * fallback for games that have not been created yet.
 *
 * Weeks: wild card = regular + 1, semifinals = regular + 2, championship = regular + 3.
 * A matchup in those weeks is sorted by who is in it. Both teams playoff seeds: a
 * bracket game. Both outside the top six: a toilet bowl game (7 v 10 and 8 v 9 in the
 * wild card week, the two winners in the semifinal week). Nothing is labelled in the
 * database; the seeds decide.
 *
 * Commissioner rules (Dec 15 2026): semifinal losers are done, no third-place game.
 * The toilet bowl runs two rounds and its winner does not pay for lunch at next
 * year's draft.
 */

export type BracketSide = { id?: string; name: string; score?: number | null; winner?: boolean; seed?: number | null };
export type BracketMatch = { first: BracketSide; second: BracketSide; state?: string | null };

export type PostseasonBracket = {
  wildCardWeek: string; semifinalWeek: string; championshipWeek: string;
  wildCardA: BracketMatch; wildCardB: BracketMatch;
  semifinalA: BracketMatch; semifinalB: BracketMatch;
  championship: BracketMatch;
  toiletA: BracketMatch; toiletB: BracketMatch; toiletFinal: BracketMatch;
  champion: string | null;
  toiletWinner: string | null;
};

type MatchupRow = { id?: string; home_franchise_id: string; away_franchise_id: string; home_score?: number | string | null; away_score?: number | string | null; result_state?: string | null; tiebreak_winner_franchise_id?: string | null; week?: { week_number?: number | null } | null };

const placeholder = (name: string): BracketSide => ({ name });

export function buildPostseasonBracket(picture: PlayoffPicture, matchups: MatchupRow[], regularWeeks: number): PostseasonBracket {
  const seedById = new Map(picture.seeds.map(entry => [entry.id, entry]));
  const bySeed = (seed: number) => picture.seeds.find(entry => entry.seed === seed) ?? null;
  const sideFor = (seed: number): BracketSide => { const entry = bySeed(seed); return entry ? { id: entry.id, name: entry.name, seed } : placeholder(`Seed ${seed}`); };

  const weekGames = (week: number) => matchups.filter(m => Number(m.week?.week_number) === week);
  const isPlayoffTeam = (id: string) => (seedById.get(id)?.seed ?? Infinity) <= PLAYOFF_TEAMS;
  const toMatch = (row: MatchupRow): BracketMatch => {
    const winnerId = row.result_state === "final" ? matchupWinner({ home_franchise_id: row.home_franchise_id, away_franchise_id: row.away_franchise_id, home_score: Number(row.home_score ?? 0), away_score: Number(row.away_score ?? 0), tiebreak_winner_franchise_id: row.tiebreak_winner_franchise_id ?? null }) : null;
    const side = (id: string, score: number | string | null | undefined): BracketSide => ({ id, name: seedById.get(id)?.name ?? "TBD", seed: seedById.get(id)?.seed ?? null, score: Number(score ?? 0), winner: winnerId === id });
    // Better seed listed first, like the placeholders.
    const home = side(row.home_franchise_id, row.home_score); const away = side(row.away_franchise_id, row.away_score);
    const [first, second] = (home.seed ?? 99) <= (away.seed ?? 99) ? [home, away] : [away, home];
    return { first, second, state: row.result_state ?? null };
  };
  const winnerName = (match: BracketMatch) => match.state === "final" ? (match.first.winner ? match.first : match.second.winner ? match.second : null) : null;

  const wildCardWeekNumber = regularWeeks + 1, semifinalWeekNumber = regularWeeks + 2, championshipWeekNumber = regularWeeks + 3;
  const wildCardGames = weekGames(wildCardWeekNumber).filter(m => isPlayoffTeam(m.home_franchise_id) && isPlayoffTeam(m.away_franchise_id)).map(toMatch);
  const toiletRoundOne = weekGames(wildCardWeekNumber).filter(m => !isPlayoffTeam(m.home_franchise_id) && !isPlayoffTeam(m.away_franchise_id)).map(toMatch);
  const semifinalGames = weekGames(semifinalWeekNumber).filter(m => isPlayoffTeam(m.home_franchise_id) && isPlayoffTeam(m.away_franchise_id)).map(toMatch);
  const toiletFinals = weekGames(semifinalWeekNumber).filter(m => !isPlayoffTeam(m.home_franchise_id) && !isPlayoffTeam(m.away_franchise_id)).map(toMatch);
  const championshipGames = weekGames(championshipWeekNumber).filter(m => isPlayoffTeam(m.home_franchise_id) && isPlayoffTeam(m.away_franchise_id)).map(toMatch);

  const hasSeed = (match: BracketMatch, seed: number) => match.first.seed === seed || match.second.seed === seed;
  const wildCardA = wildCardGames.find(m => hasSeed(m, 3)) ?? { first: sideFor(3), second: sideFor(6) };
  const wildCardB = wildCardGames.find(m => hasSeed(m, 4)) ?? { first: sideFor(4), second: sideFor(5) };

  // Semifinals re-seed: the 1 seed plays the lowest surviving seed.
  const survivors = [winnerName(wildCardA), winnerName(wildCardB)].filter((side): side is BracketSide => Boolean(side)).sort((a, b) => (a.seed ?? 99) - (b.seed ?? 99));
  const lowestSurvivor = survivors.length === 2 ? survivors[1] : null;
  const highestSurvivor = survivors.length === 2 ? survivors[0] : null;
  const semifinalA = semifinalGames.find(m => hasSeed(m, 1)) ?? { first: { ...sideFor(1), name: `${sideFor(1).name} (bye)` }, second: lowestSurvivor ? { id: lowestSurvivor.id, name: lowestSurvivor.name, seed: lowestSurvivor.seed } : placeholder("Lowest remaining seed") };
  const semifinalB = semifinalGames.find(m => hasSeed(m, 2)) ?? { first: { ...sideFor(2), name: `${sideFor(2).name} (bye)` }, second: highestSurvivor ? { id: highestSurvivor.id, name: highestSurvivor.name, seed: highestSurvivor.seed } : placeholder("Highest remaining seed") };
  const finalistA = winnerName(semifinalA), finalistB = winnerName(semifinalB);
  const championship = championshipGames[0] ?? { first: finalistA ? { id: finalistA.id, name: finalistA.name, seed: finalistA.seed } : placeholder("Semifinal A winner"), second: finalistB ? { id: finalistB.id, name: finalistB.name, seed: finalistB.seed } : placeholder("Semifinal B winner") };

  const toiletA = toiletRoundOne.find(m => hasSeed(m, 7)) ?? { first: sideFor(7), second: sideFor(10) };
  const toiletB = toiletRoundOne.find(m => hasSeed(m, 8)) ?? { first: sideFor(8), second: sideFor(9) };
  const toiletWinnerA = winnerName(toiletA), toiletWinnerB = winnerName(toiletB);
  const toiletFinal = toiletFinals[0] ?? { first: toiletWinnerA ? { id: toiletWinnerA.id, name: toiletWinnerA.name, seed: toiletWinnerA.seed } : placeholder("Toilet Bowl A winner"), second: toiletWinnerB ? { id: toiletWinnerB.id, name: toiletWinnerB.name, seed: toiletWinnerB.seed } : placeholder("Toilet Bowl B winner") };

  const weekLabel = (n: number) => `Week ${n}`;
  return {
    wildCardWeek: weekLabel(wildCardWeekNumber), semifinalWeek: weekLabel(semifinalWeekNumber), championshipWeek: weekLabel(championshipWeekNumber),
    wildCardA, wildCardB, semifinalA, semifinalB, championship, toiletA, toiletB, toiletFinal,
    champion: winnerName(championship)?.name ?? null,
    toiletWinner: winnerName(toiletFinal)?.name ?? null,
  };
}

/** What a postseason game is, for a schedule or standings card: "Wild Card",
 * "Semifinal", "Championship", "Toilet Bowl" or "Toilet Bowl Final". Null for a
 * regular-season game or a week that is not part of the postseason. */
export function postseasonGameLabel(matchup: { home_franchise_id: string; away_franchise_id: string; week?: { week_number?: number | null } | null }, picture: PlayoffPicture, regularWeeks: number): string | null {
  const week = Number(matchup.week?.week_number);
  if (!Number.isFinite(week) || week <= regularWeeks) return null;
  const seedOf = (id: string) => picture.seeds.find(entry => entry.id === id)?.seed ?? Infinity;
  const playoffGame = seedOf(matchup.home_franchise_id) <= PLAYOFF_TEAMS && seedOf(matchup.away_franchise_id) <= PLAYOFF_TEAMS;
  const round = week - regularWeeks;
  if (playoffGame) return round === 1 ? "Wild Card" : round === 2 ? "Semifinal" : round === 3 ? "Championship" : "Playoffs";
  return round === 1 ? "Toilet Bowl" : round === 2 ? "Toilet Bowl Final" : "Toilet Bowl";
}

/** Teams with no game in a postseason week because they earned the bye. */
export function postseasonByeTeams(weekNumber: number | null | undefined, matchups: { home_franchise_id: string; away_franchise_id: string; week?: { week_number?: number | null } | null }[], picture: PlayoffPicture, regularWeeks: number): string[] {
  if (weekNumber == null || weekNumber !== regularWeeks + 1) return [];
  const playing = new Set(matchups.filter(m => Number(m.week?.week_number) === weekNumber).flatMap(m => [m.home_franchise_id, m.away_franchise_id]));
  return picture.seeds.filter(entry => entry.status === "bye" && !playing.has(entry.id)).map(entry => entry.name);
}
