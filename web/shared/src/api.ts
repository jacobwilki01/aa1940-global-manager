// Client for the .NET REST API. Both panels use it.
// Revisions travel as ETags: GET with If-None-Match returns 304 when nothing changed,
// and every admin write sends If-Match so a stale tab can't overwrite newer data (412).
import type { GameDoc, GameState, GameSummary, TurnRecord } from "./types";

/** Set VITE_API_BASE at build time when the API is on another origin; empty means same origin. */
const BASE: string = import.meta.env.VITE_API_BASE ?? "";

export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
export const isConflict = (e: unknown) => e instanceof ApiError && (e.status === 412 || e.status === 409);
export const isAuth = (e: unknown) => e instanceof ApiError && e.status === 401;

const etag = (rev: number) => `"${rev}"`;
const revOf = (r: Response) => Number((r.headers.get("ETag") || "").replace(/\W/g, "")) || 0;

async function call<T>(method: string, path: string, opts: { key?: string; body?: unknown; ifMatch?: number; ifNoneMatch?: number } = {}): Promise<{ status: number; data: T | null; rev: number }> {
  const headers: Record<string, string> = {};
  if (opts.body !== undefined) headers["Content-Type"] = "application/json";
  if (opts.key) headers["X-Admin-Key"] = opts.key;
  if (opts.ifMatch !== undefined) headers["If-Match"] = etag(opts.ifMatch);
  if (opts.ifNoneMatch !== undefined) headers["If-None-Match"] = etag(opts.ifNoneMatch);
  const r = await fetch(BASE + path, { method, headers, cache: "no-store", body: opts.body === undefined ? undefined : JSON.stringify(opts.body) });
  if (r.status === 304) return { status: 304, data: null, rev: revOf(r) };
  const j = await r.json().catch(() => null);
  if (!r.ok) throw new ApiError(r.status, (j && (j.error || j.title)) || `Error ${r.status}`);
  return { status: r.status, data: j as T, rev: revOf(r) };
}

export interface RulesStatus {
  /** A rulebook is loaded and the server has an API key. */
  ready: boolean;
  configured: boolean;
  book: { title: string; pages: number; chars: number; uploadedAt: number } | null;
  perHour: number;
  perDay: number;
  maxQuestion: number;
}
export interface RulesCitation { page: number; quote: string }
export interface RulesAnswer { answered: boolean; segments: { text: string; citations: RulesCitation[] }[] }
export interface RulebookPageText { number: number; text: string }

const g = (id: string) => `/api/games/${encodeURIComponent(id)}`;

/** Public, read-only calls. */
export const publicApi = {
  listGames: async () => (await call<GameSummary[]>("GET", "/api/games")).data ?? [],
  /** Returns null when the game hasn't changed since knownRev. */
  getGame: async (id: string, knownRev?: number) => {
    const r = await call<GameState>("GET", g(id), { ifNoneMatch: knownRev });
    return r.status === 304 ? null : r.data;
  },
  rulesStatus: async () => (await call<RulesStatus>("GET", "/api/rules")).data!,
  askRules: async (question: string) => (await call<RulesAnswer>("POST", "/api/rules/ask", { body: { question } })).data!,
};

export interface WriteResult { id: string; rev: number }

/** Admin calls: need the admin password, sent as X-Admin-Key. */
export class AdminApi {
  constructor(public key: string) {}
  async check() { await call("GET", "/api/auth", { key: this.key }); }
  async create(doc: GameDoc) { return (await call<WriteResult>("POST", "/api/games", { key: this.key, body: { doc } })).data!; }
  async save(id: string, doc: GameDoc, rev: number) { return (await call<WriteResult>("PUT", g(id), { key: this.key, body: { doc }, ifMatch: rev })).data!; }
  async remove(id: string) { await call("DELETE", g(id), { key: this.key }); }
  /** Save a turn record and the updated document in one atomic write. */
  async saveTurn(id: string, turnId: string, turn: TurnRecord, doc: GameDoc, rev: number) {
    return (await call<WriteResult>("PUT", `${g(id)}/turns/${encodeURIComponent(turnId)}`, { key: this.key, body: { turn, doc }, ifMatch: rev })).data!;
  }
  async uploadRules(title: string, pages: RulebookPageText[]) {
    return (await call<NonNullable<RulesStatus["book"]>>("PUT", "/api/rules", { key: this.key, body: { title, pages } })).data!;
  }
  async deleteRules() { await call("DELETE", "/api/rules", { key: this.key }); }
  /** Remove the last turn record and save the restored document in one atomic write. */
  async undo(id: string, turnId: string, doc: GameDoc, rev: number) {
    return (await call<WriteResult>("POST", `${g(id)}/undo`, { key: this.key, body: { turnId, doc }, ifMatch: rev })).data!;
  }
}
