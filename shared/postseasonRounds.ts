import { buildPostseasonBracket, type BracketMatch, type BracketSide } from "./postseasonBracket";
import type { PlayoffPicture } from "./playoffSeeding";

/**
 * The next postseason round, derived from the bracket once a round is final.
 *
 *   Wild card week final  -> semifinals: 1 seed v lowest surviving seed, 2 seed v the
 *                            other; toilet bowl winners meet.
 *   Semifinal week final  -> championship. Semifinal losers are done; the toilet bowl
 *                            ended with its final.
 *   Championship final    -> nothing.
 *
 * Returns the games for the following week, higher seed at home, or null when the
 * round that just finished does not decide a next round, or when any game it depends
 * on is not final yet (the two wild card games for the semifinals, the two semifinals
 * for the championship; a missing toilet bowl simply produces no toilet bowl final).
 */
export type PostseasonPairing = { homeFranchiseId: string; awayFranchiseId: string; kind: "semifinal" | "championship" | "toilet_bowl_final" };

type RoundMatchup = { home_franchise_id: string; away_franchise_id: string; home_score?: number | string | null; away_score?: number | string | null; result_state?: string | null; tiebreak_winner_franchise_id?: string | null; week?: { week_number?: number | null } | null };

const winnerOf = (match: BracketMatch): BracketSide | null => (match.state === "final" ? (match.first.winner ? match.first : match.second.winner ? match.second : null) : null);
const pair = (a: BracketSide, b: BracketSide, kind: PostseasonPairing["kind"]): PostseasonPairing | null => {
  if (!a.id || !b.id || a.id === b.id) return null;
  const [home, away] = (a.seed ?? 99) <= (b.seed ?? 99) ? [a, b] : [b, a];
  return { homeFranchiseId: home.id!, awayFranchiseId: away.id!, kind };
};

export function nextPostseasonRound(picture: PlayoffPicture, matchups: RoundMatchup[], regularWeeks: number, finalizedWeek: number): { weekNumber: number; pairings: PostseasonPairing[] } | null {
  const bracket = buildPostseasonBracket(picture, matchups, regularWeeks);
  const round = finalizedWeek - regularWeeks;
  if (round === 1) {
    const a = winnerOf(bracket.wildCardA), b = winnerOf(bracket.wildCardB);
    if (!a || !b) return null;
    const oneSeed = picture.seeds.find(s => s.seed === 1), twoSeed = picture.seeds.find(s => s.seed === 2);
    if (!oneSeed || !twoSeed) return null;
    const [higher, lower] = (a.seed ?? 99) <= (b.seed ?? 99) ? [a, b] : [b, a];
    const pairings = [
      pair({ id: oneSeed.id, name: oneSeed.name, seed: 1 }, lower, "semifinal"),
      pair({ id: twoSeed.id, name: twoSeed.name, seed: 2 }, higher, "semifinal"),
    ];
    const ta = winnerOf(bracket.toiletA), tb = winnerOf(bracket.toiletB);
    if (ta && tb) pairings.push(pair(ta, tb, "toilet_bowl_final"));
    return { weekNumber: finalizedWeek + 1, pairings: pairings.filter((p): p is PostseasonPairing => Boolean(p)) };
  }
  if (round === 2) {
    const a = winnerOf(bracket.semifinalA), b = winnerOf(bracket.semifinalB);
    if (!a || !b) return null;
    const championship = pair(a, b, "championship");
    return championship ? { weekNumber: finalizedWeek + 1, pairings: [championship] } : null;
  }
  return null;
}
