/**
 * Provider-neutral boundary for future NFL feeds. Provider-specific credentials,
 * payload mapping, and refresh scheduling belong behind this contract.
 */
import { fantasyProsCacheStatus, getFantasyProsPlayerSnapshot } from "./fantasyProsCache";
import { tank01CacheKey, writeSharedCache } from "./tank01Proxy";
export type NFLAdapterStatus = {
  provider: string | null;
  configured: boolean;
  message: string;
};

export type ProviderPlayerUpdate = {
  provider: string;
  externalId: string;
  displayName: string;
  position: string | null;
  nflTeam: string | null;
  status: string;
  metadata: Record<string, unknown>;
};

export interface NFLDataAdapter {
  status(): Promise<NFLAdapterStatus>;
  normalizePlayer(input: ProviderPlayerUpdate): ProviderPlayerUpdate;
}

export type Tank01RosterPlayer = {
  playerID: string;
  longName?: string;
  pos?: string;
  teamAbv?: string;
  [key: string]: unknown;
};

export type Tank01Game = {
  gameID?: string;
  away?: string;
  home?: string;
  gameDate?: string;
  gameTime?: string;
  [key: string]: unknown;
};

export type Tank01BoxScore = {
  playerStats?: Record<string, Record<string, unknown>>;
  teamStats?: Record<string, Record<string, unknown>>;
  [key: string]: unknown;
};

class UnconfiguredNFLDataAdapter implements NFLDataAdapter {
  async status(): Promise<NFLAdapterStatus> {
    return { provider: null, configured: false, message: "No CVC NFL data provider has been configured." };
  }

  normalizePlayer(input: ProviderPlayerUpdate): ProviderPlayerUpdate {
    return input;
  }
}

export class Tank01NFLDataAdapter implements NFLDataAdapter {
  private readonly host = "tank01-nfl-live-in-game-real-time-statistics-nfl.p.rapidapi.com";

  constructor(private readonly apiKey: string) {}

  async status(): Promise<NFLAdapterStatus> {
    return { provider: "Tank01", configured: true, message: "Tank01 is connected server-side for CVC NFL team and roster data." };
  }

  normalizePlayer(input: ProviderPlayerUpdate): ProviderPlayerUpdate { return input; }

  private headers() {
    return { "x-rapidapi-host": this.host, "x-rapidapi-key": this.apiKey };
  }

  // All Tank01 calls below now use a 15s timeout, matching the pattern already used
  // for FantasyPros calls elsewhere -- none of them had one before, confirmed as the
  // cause of the "Sync all players" hang (getPlayerInfo). The same gap existed on
  // listGamesForWeek/getBoxScore, which the live scoring cron calls every 5 minutes
  // during games, and listTeams/listTeamRoster, which the active-roster sync calls --
  // any of these could have hung indefinitely the same way without ever throwing.
  async listTeams() {
    const response = await fetch(`https://${this.host}/getNFLTeams`, { headers: this.headers(), signal: AbortSignal.timeout(15_000) });
    if (!response.ok) throw new Error(`Tank01 getNFLTeams failed with status ${response.status}`);
    return response.json() as Promise<{ body?: unknown[]; error?: string }>;
  }

  async listTeamRoster(teamAbv: string) {
    const response = await fetch(`https://${this.host}/getNFLTeamRoster?teamAbv=${encodeURIComponent(teamAbv)}`, { headers: this.headers(), signal: AbortSignal.timeout(15_000) });
    if (!response.ok) throw new Error(`Tank01 getNFLTeamRoster failed with status ${response.status}`);
    const payload = await response.json() as { body?: { roster?: Tank01RosterPlayer[] }; error?: string };
    if (payload.error) throw new Error(`Tank01 getNFLTeamRoster returned ${payload.error}`);
    return payload.body?.roster ?? [];
  }

  async listGamesForWeek(week: number, season: number) {
    const params = new URLSearchParams({ week: String(week), season: String(season), seasonType: "Regular Season" });
    const response = await fetch(`https://${this.host}/getNFLGamesForWeek?${params.toString()}`, { headers: this.headers(), signal: AbortSignal.timeout(15_000) });
    if (!response.ok) throw new Error(`Tank01 getNFLGamesForWeek failed with status ${response.status}`);
    const payload = await response.json() as { body?: Tank01Game[]; error?: string };
    if (payload.error) throw new Error(`Tank01 getNFLGamesForWeek returned ${payload.error}`);
    return payload.body ?? [];
  }

  async getBoxScore(gameId: string) {
    const response = await fetch(`https://${this.host}/getNFLBoxScore?gameID=${encodeURIComponent(gameId)}`, { headers: this.headers(), signal: AbortSignal.timeout(15_000) });
    if (!response.ok) throw new Error(`Tank01 getNFLBoxScore failed with status ${response.status}`);
    const text = await response.text();
    const payload = JSON.parse(text) as { body?: Tank01BoxScore; error?: string };
    if (payload.error) throw new Error(`Tank01 getNFLBoxScore returned ${payload.error}`);
    // Write-through to the browser proxy's shared cache, under the exact key the live
    // scoring page requests. The official sync reads Tank01 fresh every five minutes,
    // while the browser's copy of a finished game can sit in that cache for up to 12
    // hours -- which is how the Live page showed a kicker one yard behind the stored
    // score (2026-11-30). With the sync feeding the cache, the page always shows the
    // box score the server last scored with, and makes no upstream call of its own.
    // Best-effort: writeSharedCache swallows its own errors.
    await writeSharedCache(tank01CacheKey("getNFLBoxScore", { gameID: gameId }), response.status, response.headers.get("content-type") ?? "application/json", text);
    return payload.body ?? {};
  }

  async getPlayerInfo(playerName: string) {
    // Timeout added: this call previously had none, unlike every other Tank01/
    // FantasyPros fetch in this codebase (which all use a 15s AbortSignal.timeout).
    // Without it, a single hanging Tank01 response never resolves OR rejects, so the
    // per-player try/catch in syncTank01SeasonStats never gets a chance to catch
    // anything -- it just blocks that whole concurrency chunk (and therefore the
    // batch, and therefore the "Sync all players" loop) forever. Confirmed live: the
    // auto-repeat sync got stuck partway through with no error and no progress.
    //
    // Also confirmed live: an entire batch came back 0 of 40 found by name, all clean
    // "not found" results rather than thrown errors -- the playerName-based search
    // itself is unreliable, not a network/rate-limit issue. Prefer getPlayerInfoById
    // below when a player already has a confirmed Tank01 ID (from tonight's
    // active-roster sync); this name-based path remains the fallback for players who
    // don't have one linked yet.
    const response = await fetch(`https://${this.host}/getNFLPlayerInfo?playerName=${encodeURIComponent(playerName)}&getStats=true`, { headers: this.headers(), signal: AbortSignal.timeout(15_000) });
    if (!response.ok) throw new Error(`Tank01 getNFLPlayerInfo failed with status ${response.status}`);
    const payload = await response.json() as { body?: Record<string, unknown> | Record<string, unknown>[]; error?: string };
    if (payload.error) throw new Error(`Tank01 getNFLPlayerInfo returned ${payload.error}`);
    return Array.isArray(payload.body) ? payload.body[0] ?? null : payload.body ?? null;
  }

  /** Looks up a player by their confirmed Tank01 playerID (from listTeamRoster) rather
   * than searching by name -- an exact ID lookup instead of a fuzzy name search that's
   * confirmed to fail systematically for real, active players. */
  async getPlayerInfoById(playerId: string) {
    const response = await fetch(`https://${this.host}/getNFLPlayerInfo?playerID=${encodeURIComponent(playerId)}&getStats=true`, { headers: this.headers(), signal: AbortSignal.timeout(15_000) });
    if (!response.ok) throw new Error(`Tank01 getNFLPlayerInfo (by ID) failed with status ${response.status}`);
    const payload = await response.json() as { body?: Record<string, unknown> | Record<string, unknown>[]; error?: string };
    if (payload.error) throw new Error(`Tank01 getNFLPlayerInfo (by ID) returned ${payload.error}`);
    return Array.isArray(payload.body) ? payload.body[0] ?? null : payload.body ?? null;
  }

  /** Per-game box scores for one player in one season, keyed by gameID
   * ("20260913_BUF@HOU" -- away@home). Powers the player profile's Game Log tab. */
  async getGamesForPlayer(playerId: string, season: number) {
    const response = await fetch(`https://${this.host}/getNFLGamesForPlayer?playerID=${encodeURIComponent(playerId)}&season=${season}`, { headers: this.headers(), signal: AbortSignal.timeout(15_000) });
    if (!response.ok) throw new Error(`Tank01 getNFLGamesForPlayer failed with status ${response.status}`);
    const payload = await response.json() as { body?: Record<string, unknown>; error?: string };
    if (payload.error) throw new Error(`Tank01 getNFLGamesForPlayer returned ${payload.error}`);
    return payload.body ?? {};
  }

  /** Full-season schedule for one NFL team. Powers the player profile's Schedule tab. */
  async getTeamSchedule(teamAbv: string, season: number) {
    const response = await fetch(`https://${this.host}/getNFLTeamSchedule?teamAbv=${encodeURIComponent(teamAbv)}&season=${season}`, { headers: this.headers(), signal: AbortSignal.timeout(15_000) });
    if (!response.ok) throw new Error(`Tank01 getNFLTeamSchedule failed with status ${response.status}`);
    const payload = await response.json() as { body?: { schedule?: Record<string, unknown>[] }; error?: string };
    if (payload.error) throw new Error(`Tank01 getNFLTeamSchedule returned ${payload.error}`);
    return payload.body?.schedule ?? [];
  }
}

export class FantasyProsNFLDataAdapter implements NFLDataAdapter {
  async status(): Promise<NFLAdapterStatus> {
    const cache = await fantasyProsCacheStatus();
    return { provider: "FantasyPros", configured: cache.configured, message: cache.fresh ? "FantasyPros CVC player data is available from the server-side cache." : "FantasyPros is configured; a commissioner refresh will populate or renew the CVC server-side cache." };
  }

  normalizePlayer(input: ProviderPlayerUpdate): ProviderPlayerUpdate { return input; }

  async listPlayerSnapshot() {
    return getFantasyProsPlayerSnapshot();
  }
}

let adapter: NFLDataAdapter = process.env.TANK01_RAPIDAPI_KEY
  ? new Tank01NFLDataAdapter(process.env.TANK01_RAPIDAPI_KEY)
  : new UnconfiguredNFLDataAdapter();

export function getNFLDataAdapter() { return adapter; }

export function getFantasyProsDataAdapter() {
  return process.env.FANTASYPROS_API_KEY ? new FantasyProsNFLDataAdapter() : null;
}

/** Used by a future server-only provider integration; never invoke this from the browser. */
export function registerNFLDataAdapter(nextAdapter: NFLDataAdapter) { adapter = nextAdapter; }
