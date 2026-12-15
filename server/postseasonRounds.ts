import { computePlayoffPicture, type SeedingGame, type SeedingTeam } from "../shared/playoffSeeding";
import { nextPostseasonRound, type PostseasonPairing } from "../shared/postseasonRounds";
import { isRegularSeasonWeek, regularSeasonWeekCount } from "../shared/regularSeason";
import { computeSeasonRecords } from "../shared/seasonRecords";
import { withTiebreaks } from "./matchupTiebreak";
import { supabase, unwrap } from "./supabase";

/**
 * Creates the next postseason round once a playoff week is final. Called by the
 * scoring sync right after it finalizes a week past regular_season_weeks; safe to
 * call again (a team already scheduled in the target week is skipped, so a rerun
 * never doubles a game). Seeding is recomputed from regular-season results the same
 * way the Standings and Playoffs pages do, so the pairings match the bracket shown.
 */
export type PostseasonRoundResult = { weekNumber: number | null; created: PostseasonPairing[]; skipped: PostseasonPairing[]; reason?: string };

const ROUND_LABELS: Record<number, string> = { 1: "Wild Card", 2: "Semifinals", 3: "Championship" };

export async function createNextPostseasonRound(seasonId: string, finalizedWeekNumber: number): Promise<PostseasonRoundResult> {
  const season = unwrap(await supabase.from("season").select("id, regular_season_weeks").eq("id", seasonId).maybeSingle());
  const regularWeeks = regularSeasonWeekCount(season);
  if (finalizedWeekNumber < regularWeeks) return { weekNumber: null, created: [], skipped: [], reason: "Regular-season week; no round to create." };

  const franchises = unwrap(await supabase.from("franchise").select("id, name, division_name, display_order").eq("is_active", true)) ?? [];
  const weeks = unwrap(await supabase.from("schedule_week").select("id, week_number, label, status").eq("season_id", seasonId).order("week_number")) ?? [];
  const weekIds = weeks.map(week => week.id);
  if (!weekIds.length) return { weekNumber: null, created: [], skipped: [], reason: "No schedule weeks." };
  const weekById = new Map(weeks.map(week => [week.id, week]));
  // The wild card round comes from the seeding, so it needs every regular-season
  // week final; a later round needs only its own previous week, checked by the
  // pairing logic from the games themselves.
  if (finalizedWeekNumber === regularWeeks) {
    const regularWeeksRows = weeks.filter(week => isRegularSeasonWeek(week.week_number, regularWeeks));
    if (regularWeeksRows.length < regularWeeks || regularWeeksRows.some(week => week.status !== "final")) return { weekNumber: null, created: [], skipped: [], reason: "The regular season is not final yet." };
  }
  const rawMatchups = unwrap(await supabase.from("matchup").select("id, schedule_week_id, home_franchise_id, away_franchise_id, home_score, away_score, result_state").in("schedule_week_id", weekIds)) ?? [];
  const matchups = (await withTiebreaks(rawMatchups)).map(matchup => ({ ...matchup, week: { week_number: weekById.get(matchup.schedule_week_id)?.week_number ?? null } }));

  const regularFinal = matchups.filter(matchup => matchup.result_state === "final" && isRegularSeasonWeek(matchup.week.week_number, regularWeeks));
  const records = computeSeasonRecords(franchises, regularFinal);
  const teams: SeedingTeam[] = franchises.map(franchise => {
    const record = records.get(franchise.id)!;
    return { id: franchise.id, name: franchise.name, division: franchise.division_name ?? "Unassigned", wins: record.wins, losses: record.losses, pointsFor: record.pointsFor, divisionWins: record.divisionWins, divisionLosses: record.divisionLosses, displayOrder: Number(franchise.display_order ?? 0) };
  });
  const games: SeedingGame[] = regularFinal.map(matchup => ({ homeId: matchup.home_franchise_id, awayId: matchup.away_franchise_id, homeScore: Number(matchup.home_score ?? 0), awayScore: Number(matchup.away_score ?? 0), tiebreakWinnerId: matchup.tiebreak_winner_franchise_id ?? null }));
  const picture = computePlayoffPicture(teams, games);

  const next = nextPostseasonRound(picture, matchups, regularWeeks, finalizedWeekNumber);
  if (!next) return { weekNumber: null, created: [], skipped: [], reason: `Week ${finalizedWeekNumber} decides no further round, or its games are not all final.` };

  // The target week row: already there when the commissioner created it, else made now.
  let targetWeek = weeks.find(week => week.week_number === next.weekNumber);
  if (!targetWeek) {
    const label = `Week ${next.weekNumber} · ${ROUND_LABELS[next.weekNumber - regularWeeks] ?? "Playoffs"}`;
    const inserted = unwrap(await supabase.from("schedule_week").insert({ season_id: seasonId, week_number: next.weekNumber, label, status: "upcoming" }).select("id, week_number, label, status").single());
    if (!inserted) throw new Error(`Could not create schedule week ${next.weekNumber}.`);
    targetWeek = inserted;
  }

  const alreadyPlaying = new Set(matchups.filter(matchup => matchup.schedule_week_id === targetWeek!.id).flatMap(matchup => [matchup.home_franchise_id, matchup.away_franchise_id]));
  const created: PostseasonPairing[] = []; const skipped: PostseasonPairing[] = [];
  for (const pairing of next.pairings) {
    if (alreadyPlaying.has(pairing.homeFranchiseId) || alreadyPlaying.has(pairing.awayFranchiseId)) { skipped.push(pairing); continue; }
    unwrap(await supabase.from("matchup").insert({ schedule_week_id: targetWeek.id, home_franchise_id: pairing.homeFranchiseId, away_franchise_id: pairing.awayFranchiseId, result_state: "upcoming" }).select("id").single());
    alreadyPlaying.add(pairing.homeFranchiseId); alreadyPlaying.add(pairing.awayFranchiseId);
    created.push(pairing);
  }
  return { weekNumber: next.weekNumber, created, skipped };
}
