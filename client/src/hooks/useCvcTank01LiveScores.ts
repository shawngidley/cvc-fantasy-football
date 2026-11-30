import { useCallback, useEffect, useRef, useState } from "react";
import { calculateCvcFantasyPoints, type CvcScoringRule, type Tank01LiveStats } from "@shared/cvcScoring";
import { computeKickoffUtc } from "@shared/nflKickoff";
import { normalizePlayerName } from "@shared/playerNameMatch";
import { applyKickerEventsToKicking, getKickerEventsForPlayer, parseEspnKickerEvents, type KickerPlayEvent } from "@shared/espnKickerEvents";
import { applyDstTouchdownsToDefense, parseEspnDstTouchdowns } from "@shared/espnDstTouchdowns";

const TANK01_BASE_URL = "/api/tank01";
const POLL_INTERVAL_MS = 60_000;
// Every ESPN read is bounded. A rejected fetch is already caught per date, but a hung
// one is not -- the await simply never settles -- and since the stat lines are now
// published in a single pass AFTER this returns, a hang would leave the page with no
// scores at all rather than Tank01's uncorrected ones. A timeout rejects into that
// same catch, so the worst case is the pre-correction behaviour.
const ESPN_FETCH_TIMEOUT_MS = 8_000;

type TankGame = { gameID?: string; away?: string; home?: string; gameDate?: string; gameTime?: string };
export type LiveStatMap = Record<string, Tank01LiveStats>;
export type CvcNflMatchup = { opponent: string; isHome: boolean; gameTime: string; gameDate: string; gameId: string };

const normalizeTeam = (value: string) => ({ kan: "kc", tam: "tb", arz: "ari", jax: "jac", was: "wsh" }[value.toLowerCase()] ?? value.toLowerCase());

// Kickoff parsing lives in @shared/nflKickoff (real Eastern offset, see that file).
export { computeKickoffUtc };

// CRITICAL: these two checks must stay separate. Using one wide window for both
// "should we fetch this game's box score at all" AND "should the recurring 60-second
// poll keep rescheduling itself" caused a real production incident in WRC (this same
// architecture): once any game kicked off, the poll never stopped for the entire wide
// window -- every open browser tab kept hitting Tank01/ESPN every 30 seconds,
// continuously, for the full window (hours or days) even though the actual game ended
// in ~3-4 hours. That's more than enough sustained volume to exhaust an API quota that
// was previously fine.
//
// isGameFetchEligible (wide -- effectively the rest of the CVC week): which games are
// worth fetching a box score for at all. Deliberately has NO upper bound -- the caller
// already scopes the schedule fetch to just the current week's ~16 games via
// getNFLGamesForWeek, so there's no risk of pulling in a stale game from a different
// week. A fixed time-based upper bound here (this previously used 24h) caused a real
// bug: once a game aged past that window, its stats simply stopped being fetched at
// all and disappeared from Live Scoring mid-week, even though that game's results
// still count for the whole CVC week (through Sunday/Monday games and the Friday
// correction window). Same reasoning already applied server-side in
// tank01ScoringSync.ts's hasKickedOff, which also has no upper bound for the same
// reason -- this just brings the client-side check in line with that.
/** Merges a poll's freshly fetched kicker events into the events already captured for
 * this week. A recurring poll only refetches games still in progress, so replacing
 * would wipe the events for games that have since gone final -- hence the merge.
 *
 * Keyed on playKey, NOT on the play text. Two real kicks by the same kicker at the
 * same distance carry byte-identical ESPN text (Brandon Aubrey's two 52-yarders in
 * DAL @ SF on 2026-11-15, both " B.Aubrey 52 yard field goal is GOOD, Center-T.Sieg,
 * Holder-B.Anger."), so a text key dropped the second one here even after the parser
 * and the fetch loop were fixed to keep it: the score was right, because that uses
 * the freshly fetched array directly, while the badge read this merged state and
 * showed one kick. playKey is ESPN's own play id for any real payload, which is
 * unique across games too. The text key remains only as a fallback for an event with
 * no playKey. */
export function mergeKickerEvents(previous: KickerPlayEvent[], incoming: KickerPlayEvent[]): KickerPlayEvent[] {
  const key = (event: KickerPlayEvent) => event.playKey ?? `${event.playerName}|${event.type}|${event.outcome}|${event.yards}|${event.text}`;
  const seen = new Set(previous.map(key));
  const merged = previous.slice();
  for (const event of incoming) {
    const eventKey = key(event);
    if (!seen.has(eventKey)) { seen.add(eventKey); merged.push(event); }
  }
  return merged;
}

export function isGameFetchEligible(gameDate?: string, gameTime?: string): boolean {
  const kickoff = computeKickoffUtc(gameDate, gameTime);
  if (kickoff === null) return false;
  return Date.now() >= kickoff;
}

// isGameCurrentlyLive (narrow, ~4.5h from kickoff): whether the RECURRING poll should
// keep rescheduling itself. The poll still does one fetch for anything fetch-eligible,
// but only keeps re-scheduling while something is within this narrow window. Once
// nothing is, it fetches once more and stops.
export function isGameCurrentlyLive(gameDate?: string, gameTime?: string): boolean {
  const kickoff = computeKickoffUtc(gameDate, gameTime);
  if (kickoff === null) return false;
  const now = Date.now();
  return now >= kickoff && now <= kickoff + 4.5 * 60 * 60 * 1000;
}


/** Fetches real per-kick FG/XP events from ESPN's play-by-play for each active game,
 * matching WRC's proven approach: for each active game's date, fetch ESPN's scoreboard
 * to find the matching event ID (by home/away team abbreviation), then fetch that
 * event's summary and parse kicker plays out of the play-by-play text. This exists
 * because Tank01's live box score doesn't reliably include FG yardage at all -- CVC's
 * own scoring needs exact yardage (0.1 pts/yard), not just a made-count. */
async function fetchEspnKickerEvents(activeGames: TankGame[]): Promise<{ kickerEvents: KickerPlayEvent[]; dstTouchdownsByTeam: Record<string, number> }> {
  const events: KickerPlayEvent[] = [];
  // D/ST touchdowns per team (lowercase CVC code) from ESPN's scoring plays, which
  // replace Tank01's unreliable count -- see @shared/espnDstTouchdowns. Only teams
  // whose summary carried a scoring-plays list appear; one game per team per week.
  const dstTouchdownsByTeam: Record<string, number> = {};
  const seen = new Set<string>();
  const dates = Array.from(new Set(activeGames.map(game => game.gameDate).filter((date): date is string => Boolean(date))));
  for (const date of dates) {
    try {
      const scoreboard = await fetch(`/api/espn/scoreboard?dates=${date}`, { signal: AbortSignal.timeout(ESPN_FETCH_TIMEOUT_MS) });
      if (!scoreboard.ok) continue;
      const payload = await scoreboard.json() as { events?: Array<{ id?: string; competitions?: Array<{ competitors?: Array<{ homeAway?: string; team?: { abbreviation?: string } }> }> }> };
      for (const game of activeGames.filter(candidate => candidate.gameDate === date)) {
        const espnEvent = payload.events?.find(candidate => {
          const competitors = candidate.competitions?.[0]?.competitors ?? [];
          const home = competitors.find(item => item.homeAway === "home")?.team?.abbreviation;
          const away = competitors.find(item => item.homeAway === "away")?.team?.abbreviation;
          return normalizeTeam(home ?? "") === normalizeTeam(game.home ?? "") && normalizeTeam(away ?? "") === normalizeTeam(game.away ?? "");
        });
        if (!espnEvent?.id) continue;
        const summary = await fetch(`/api/espn/summary?event=${espnEvent.id}`, { signal: AbortSignal.timeout(ESPN_FETCH_TIMEOUT_MS) });
        if (!summary.ok) continue;
        const summaryJson = await summary.json();
        const dstTouchdowns = parseEspnDstTouchdowns(summaryJson);
        if (dstTouchdowns) for (const [team, count] of Array.from(dstTouchdowns)) dstTouchdownsByTeam[normalizeTeam(team)] = count;
        for (const play of parseEspnKickerEvents(summaryJson)) {
          // Keyed per ESPN game + individual play, not per play text: two real kicks by
          // the same kicker at the same distance have byte-identical text, and the old
          // text key silently dropped the second one (see KickerPlayEvent.playKey).
          // The text key is only a fallback for an event that somehow has no playKey.
          const key = `${espnEvent.id}|${play.playKey ?? `${play.playerName}|${play.type}|${play.outcome}|${play.yards}|${play.text}`}`;
          if (!seen.has(key)) { seen.add(key); events.push(play); }
        }
      }
    } catch { /* one bad date's ESPN fetch shouldn't block the rest */ }
  }
  return { kickerEvents: events, dstTouchdownsByTeam };
}

export function useCvcTank01LiveScores(week: number | undefined, season: number | undefined, rules: CvcScoringRule[]) {
  const [isPolling, setIsPolling] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [nflMatchups, setNflMatchups] = useState<Record<string, CvcNflMatchup>>({});
  const [statLines, setStatLines] = useState<LiveStatMap>({});
  const [kickerEvents, setKickerEvents] = useState<KickerPlayEvent[]>([]);
  // ESPN D/ST touchdown counts per team seen so far this week (see fetchEspnKickerEvents).
  const dstTouchdownsRef = useRef<Record<string, number>>({});
  // Same for kicker events: the merged set lives in a ref so the single publish below
  // can apply it synchronously; the state copy is what the page reads for badges.
  const kickerEventsRef = useRef<KickerPlayEvent[]>([]);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Guards against the effect re-running (e.g. because `rules` -- an array built with
  // `rules.data ?? []` in the caller -- gets a new reference on every render, which it
  // does here every 60s as this hook's own state updates trigger a parent re-render)
  // and firing an unconditional "initial fetch" again even after polling had already
  // determined no game is in progress for this week. Once set, every fetch attempt --
  // including that unconditional initial one -- is skipped for as long as `week`
  // matches, making the stop guaranteed rather than dependent on the effect never
  // re-running.
  const stoppedForWeekRef = useRef<number | null>(null);
  // The full fetch-eligible (wide) box-score fetch, which populates already-final
  // games, runs only once per week; every recurring poll after that fetches box
  // scores only for games isGameCurrentlyLive still considers in progress. Final
  // games' stats don't change, so refetching all of them every 60s was the bulk of
  // Tank01 call volume during a live week. Persists across effect re-runs like
  // stoppedForWeekRef, for the same reason.
  const initialFetchDoneForWeekRef = useRef<number | null>(null);
  // The week this hook is currently showing. Everything fetched is tagged with the week it was
  // requested for, and a result that arrives after the week changed is thrown away.
  const activeWeekRef = useRef<number | undefined>(week);

  const load = useCallback(async () => {
    if (!week || !season || !rules.length) return { loaded: false, fetchEligibleGames: [] as TankGame[], anyCurrentlyLive: false };
    const response = await fetch(`${TANK01_BASE_URL}/getNFLGamesForWeek?week=${week}&seasonType=Regular%20Season&season=${season}`);
    if (!response.ok) throw new Error(`Tank01 schedule request failed (${response.status})`);
    const payload = await response.json() as { body?: TankGame[] };
    if (activeWeekRef.current !== week) return { loaded: false, fetchEligibleGames: [] as TankGame[], anyCurrentlyLive: false }; // week changed while this request was in flight
    const games = payload.body ?? [];
    const nextMatchups: Record<string, CvcNflMatchup> = {};
    for (const game of games) {
      if (!game.gameID || !game.away || !game.home) continue;
      nextMatchups[normalizeTeam(game.away)] = { opponent: normalizeTeam(game.home), isHome: false, gameTime: game.gameTime ?? "", gameDate: game.gameDate ?? "", gameId: game.gameID };
      nextMatchups[normalizeTeam(game.home)] = { opponent: normalizeTeam(game.away), isHome: true, gameTime: game.gameTime ?? "", gameDate: game.gameDate ?? "", gameId: game.gameID };
    }
    setNflMatchups(nextMatchups);
    const fetchEligibleGames = games.filter(game => game.gameID && isGameFetchEligible(game.gameDate, game.gameTime));
    const anyCurrentlyLive = games.some(game => game.gameID && isGameCurrentlyLive(game.gameDate, game.gameTime));
    return { loaded: true, fetchEligibleGames, anyCurrentlyLive };
  }, [rules.length, season, week]);

  const refresh = useCallback(async () => {
    if (week != null && stoppedForWeekRef.current === week) { setIsPolling(false); return false; }
    const requestWeek = week;
    try {
      const { loaded, fetchEligibleGames, anyCurrentlyLive } = await load();
      // Back off for now, but NEVER latch the week off here. An empty list means either
      // load() bailed before week/season/rules had arrived (loaded === false), or no game
      // is fetch-eligible yet -- neither is evidence the week is over. Stopping on this
      // path is what broke WRC: on mount, before those inputs resolved, the very first
      // pass marked the week stopped, and the guard above then skipped every later fetch
      // including the initial full one, so every score stayed 0.0 for the whole week.
      // Returning false only pauses this timer chain; the effect re-runs and retries when
      // load()'s inputs change.
      if (!loaded || !fetchEligibleGames.length) { setIsPolling(false); return false; }
      setIsPolling(true);
      setError(null);
      // Wide fetch only once per week (populates already-final games); every
      // recurring poll after that only refetches games still likely in progress.
      const needFullFetch = week == null || initialFetchDoneForWeekRef.current !== week;
      const gamesToFetch = needFullFetch
        ? fetchEligibleGames
        : fetchEligibleGames.filter(game => isGameCurrentlyLive(game.gameDate, game.gameTime));
      const nextStatLines: LiveStatMap = {};
      await Promise.all(gamesToFetch.map(async game => {
        // Plain box score, no Tank01 fantasy-point params: CVC scores from the raw stats
        // and never reads Tank01's computed points, and this exact query is the cache
        // key the server's own five-minute sync writes through to (nflDataAdapter.
        // getBoxScore), so the page reads the box score the server last scored with.
        const url = `${TANK01_BASE_URL}/getNFLBoxScore?gameID=${encodeURIComponent(game.gameID ?? "")}`;
        const response = await fetch(url);
        if (!response.ok) throw new Error(`Tank01 box-score request failed (${response.status})`);
        const payload = await response.json() as {
          body?: {
            playerStats?: Record<string, Record<string, unknown>>;
            // Confirmed live: this is general team offense stats (totalYards,
            // rushingAttempts, etc.) -- NOT the dedicated defensive-scoring source.
            teamStats?: Record<string, Record<string, unknown>>;
            // Confirmed live: the actual DST scoring source, keyed "away"/"home" with
            // the real team code inside each entry's own teamAbv field (not the outer
            // key itself, which is just the literal string "away"/"home").
            DST?: Record<string, Record<string, unknown>>;
          };
        };
        // Confirmed live: Tank01's playerStats entries have no "pos" field at all --
        // position must come from the caller (CVC's own player record) at lookup time,
        // not from this raw stat line. Store the raw stat here; getCvcLivePoints
        // computes fantasy points lazily once it has the real position.
        for (const stat of Object.values(payload.body?.playerStats ?? {})) {
          const name = String(stat.longName ?? "");
          if (!name) continue;
          const nameKey = normalizePlayerName(name);
          nextStatLines[nameKey] = stat as Tank01LiveStats;
          const rawTeam = stat.team ?? stat.teamAbv ?? stat.team_abv ?? stat.currentTeam;
          if (rawTeam) nextStatLines[`${nameKey}|${normalizeTeam(String(rawTeam))}`] = stat as Tank01LiveStats;
        }
        for (const stat of Object.values(payload.body?.DST ?? {})) {
          const teamAbv = String(stat.teamAbv ?? "");
          if (teamAbv) nextStatLines[`dst:${normalizeTeam(teamAbv)}`] = { Defense: stat as unknown as Record<string, string | number> };
        }
      }));
      if (activeWeekRef.current !== requestWeek) return false; // the owner switched weeks mid-fetch: drop this week's data

      // ESPN corrections are fetched BEFORE anything is published, and the Tank01 lines
      // and the corrections go out in one setStatLines. Publishing Tank01 first and
      // patching a moment later made every score visibly jump on load (a kicker at
      // Tank01's bogus yardage, then at ESPN's real yardage; a D/ST at Tank01's
      // touchdown count, then at ESPN's). Owners read the first number as the score.
      // Tank01's live box score doesn't reliably include FG yardage at all, so without
      // the kicker override a made field goal scores as if it were 0 yards; D/ST
      // touchdowns come from ESPN's scoring plays because Tank01's count is unreliable
      // either way (see @shared/espnDstTouchdowns). Only the field(s) ESPN actually
      // answered for are overridden; a kicker ESPN found no events for, or a game
      // ESPN gave no scoring plays for, keeps Tank01's line.
      try {
        const espn = await fetchEspnKickerEvents(gamesToFetch);
        if (activeWeekRef.current !== requestWeek) return false;
        // Merged per team / per play across polls (a later poll only re-fetches games
        // still in progress, so overwriting would drop games that have since gone final).
        dstTouchdownsRef.current = { ...dstTouchdownsRef.current, ...espn.dstTouchdownsByTeam };
        kickerEventsRef.current = mergeKickerEvents(kickerEventsRef.current, espn.kickerEvents);
        setKickerEvents(kickerEventsRef.current);
      } catch { /* ESPN fetch failing shouldn't break the rest of live scoring; Tank01's lines publish as they are */ }
      const dstTouchdowns = dstTouchdownsRef.current;
      const kickerEvents = kickerEventsRef.current;
      setStatLines(current => {
        // Merge rather than replace: a recurring poll only fetches games still in
        // progress, so overwriting would wipe the stat lines already captured for
        // games that have since gone final.
        const next: LiveStatMap = { ...current, ...nextStatLines };
        // D/ST touchdown counts, set (never added), so re-applying is harmless.
        for (const [team, count] of Object.entries(dstTouchdowns)) {
          const key = `dst:${team}`;
          const entry = next[key] as Record<string, unknown> | undefined;
          if (!entry?.Defense) continue;
          next[key] = { ...entry, Defense: applyDstTouchdownsToDefense(entry.Defense as Record<string, unknown>, count) } as Tank01LiveStats;
        }
        if (kickerEvents.length) {
          for (const key of Object.keys(next)) {
            if (key.startsWith("dst:")) continue;
            const entry = next[key] as Record<string, unknown>;
            const longName = String(entry.longName ?? "");
            const existingKicking = entry.Kicking as Record<string, unknown> | undefined;
            // Only a player Tank01 already flagged with FG attempt data is treated as
            // a place-kicker here -- a returner's Kicking field (kick-return yards)
            // has no fgMade at all, so this avoids misapplying FG/XP data to them even
            // if their name happens to match an ESPN kicker event.
            if (!longName || !existingKicking || existingKicking.fgMade === undefined) continue;
            const playerEvents = getKickerEventsForPlayer(kickerEvents, longName);
            if (!playerEvents.length) continue;
            next[key] = { ...entry, Kicking: applyKickerEventsToKicking(existingKicking, playerEvents) } as Tank01LiveStats;
          }
        }
        return next;
      });
      setLastUpdated(new Date());
      // CRITICAL: this must be anyCurrentlyLive (narrow window), not
      // fetchEligibleGames.length > 0 (wide window). Returning true here is what tells
      // the poll loop to reschedule itself again in 60 seconds -- tying that decision to
      // the wide window is exactly what caused the runaway-polling incident: the poll
      // would never stop for up to 24 hours after any kickoff, regardless of whether the
      // game itself had already ended hours earlier.
      // Both latches require this pass to have actually fetched box scores. If
      // gamesToFetch was empty there is nothing populated yet, so the next pass must
      // still be allowed to run its full fetch rather than treating the week as done.
      const populated = gamesToFetch.length > 0;
      if (populated && week != null) initialFetchDoneForWeekRef.current = week;
      if (!anyCurrentlyLive && populated && week != null && initialFetchDoneForWeekRef.current === week) stoppedForWeekRef.current = week;
      return anyCurrentlyLive;
    } catch (cause) {
      setIsPolling(false);
      setError(cause instanceof Error ? cause.message : "Tank01 live data could not load.");
      return false;
    }
  }, [load, rules]);

  // Switching weeks (the Lineup page has a week picker) must not carry the previous week's stat
  // lines or kicker events into the new one. Stat lines and kicker events are merged across polls,
  // so without this a kicker's old FG events were added to the new week's, and a player on a bye
  // kept last week's points. This effect is declared before the polling effect so the reset
  // happens first. The per week "already fetched / stopped" latches are cleared too, otherwise
  // returning to a week that already finished would never reload its data.
  useEffect(() => {
    activeWeekRef.current = week;
    stoppedForWeekRef.current = null;
    initialFetchDoneForWeekRef.current = null;
    setStatLines({});
    setKickerEvents([]);
    dstTouchdownsRef.current = {};
    kickerEventsRef.current = [];
    setNflMatchups({});
    setLastUpdated(null);
    setError(null);
  }, [week]);

  useEffect(() => {
    let active = true;
    const cycle = async () => { const shouldPoll = await refresh(); if (active && shouldPoll) timer.current = setTimeout(cycle, POLL_INTERVAL_MS); };
    void cycle();
    return () => { active = false; if (timer.current) clearTimeout(timer.current); };
  }, [refresh]);

  return { statLines, nflMatchups, isPolling, lastUpdated, error, kickerEvents };
}

/** Looks up a player's raw live stat line (for rendering real game stats), using the
 * exact same key logic as getCvcLivePoints. */
export function getCvcLiveStatLine(statLines: LiveStatMap, playerName: string, position: string, nflTeam: string | null | undefined): Tank01LiveStats | null {
  if (position === "DST") return statLines[`dst:${normalizeTeam(nflTeam ?? "")}`] ?? null;
  const nameKey = normalizePlayerName(playerName);
  if (nflTeam) {
    const teamKey = `${nameKey}|${normalizeTeam(nflTeam)}`;
    if (statLines[teamKey]) return statLines[teamKey];
  }
  return statLines[nameKey] ?? null;
}

/** Computes a player's live fantasy points lazily, from the raw stat line, using the
 * position the CALLER supplies (CVC's own player record) -- not a pre-computed score,
 * since Tank01's box score gives no reliable position of its own to compute with in
 * advance, and CVC's scoring rules are position-gated (ruleValue only matches a rule
 * when applies_to_positions includes the given position). */
export function getCvcLivePoints(statLines: LiveStatMap, playerName: string, position: string, nflTeam: string | null | undefined, rules: CvcScoringRule[]): number | null {
  const stat = getCvcLiveStatLine(statLines, playerName, position, nflTeam);
  if (!stat) return null;
  return calculateCvcFantasyPoints(stat, position, rules);
}
