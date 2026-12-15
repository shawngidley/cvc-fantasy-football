import { isRegularSeasonWeek, regularSeasonWeekCount } from "@shared/regularSeason";
import { computePlayoffPicture, type PlayoffPicture, type SeededTeam, type SeedingGame, type SeedingTeam } from "@shared/playoffSeeding";

/** The playoff picture from the league overview query, built one way for the Playoffs
 * tab and the Standings table so the two can never disagree. `seasonOver` is true once
 * every regular-season week is final, which is when the picture stops being "if the
 * season ended today" and becomes the real seeding. */
export type OverviewPlayoffPicture = { picture: PlayoffPicture; seasonOver: boolean; finalWeeks: number; regularWeeks: number; bySeedId: Map<string, SeededTeam> };

export function buildPlayoffPicture(data: any): OverviewPlayoffPicture | null {
  if (!data?.franchises?.length) return null;
  const teams: SeedingTeam[] = data.franchises.map((franchise: any) => {
    const [divisionWins, divisionLosses] = String(franchise.divisionRecord ?? "0–0").split(/[–-]/).map((value: string) => Number(value) || 0);
    return { id: franchise.id, name: franchise.name, division: franchise.division_name ?? "Unassigned", wins: Number(franchise.wins ?? 0), losses: Number(franchise.losses ?? 0), pointsFor: Number(franchise.pointsFor ?? 0), divisionWins, divisionLosses, displayOrder: Number(franchise.display_order ?? 0) };
  });
  const regularWeeks = regularSeasonWeekCount(data.season);
  // Seeding is decided by regular-season games only; playoff results never reseed.
  const finalMatchups = (data.matchups ?? []).filter((matchup: any) => matchup.result_state === "final" && isRegularSeasonWeek(Number(matchup.week?.week_number), regularWeeks));
  const games: SeedingGame[] = finalMatchups.map((matchup: any) => ({ homeId: matchup.home_franchise_id, awayId: matchup.away_franchise_id, homeScore: Number(matchup.home_score ?? 0), awayScore: Number(matchup.away_score ?? 0), tiebreakWinnerId: matchup.tiebreak_winner_franchise_id ?? null }));
  const picture = computePlayoffPicture(teams, games);
  // A regular-season week counts as final only when every game in it is final.
  const weekNumbers = new Set<number>((data.matchups ?? []).map((m: any) => Number(m.week?.week_number)).filter((n: number) => Number.isFinite(n) && n <= regularWeeks));
  const finalWeeks = Array.from(weekNumbers).filter(week => (data.matchups ?? []).filter((m: any) => Number(m.week?.week_number) === week).every((m: any) => m.result_state === "final")).length;
  const seasonOver = finalWeeks >= regularWeeks;
  return { picture, seasonOver, finalWeeks, regularWeeks, bySeedId: new Map(picture.seeds.map(entry => [entry.id, entry])) };
}

export const playoffStatusLabel = (entry: SeededTeam) => entry.status === "bye" ? "Bye" : entry.status === "wild_card" ? "Wild card" : "Out";
export const playoffStatusTone = (entry: SeededTeam) => entry.status === "bye" ? "bg-[#dcae37] text-cvc-deep" : entry.status === "wild_card" ? "bg-emerald-700 text-white" : "bg-slate-200 text-slate-600";
