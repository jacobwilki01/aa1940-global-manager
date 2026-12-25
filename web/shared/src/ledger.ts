// The collect-income step: pure functions over the game document and a draft.
// Ported from the inline logic of vercel-app/public/admin.html so it can be unit tested.
import { ADJ, NO, POWERS, TT, UNITS, currentPower, powerOfEcon, priceFor, sideOf, turnId } from "./rules";
import type { Answer, ConvoyHit, EconId, EconTurn, GameDoc, PowerId, TurnRecord } from "./types";

export interface EconDraft {
  /** Controls its capital? null = not answered yet. */
  cap: boolean | null;
  /** Other spending (repairs etc.), as typed. */
  spent: string;
  buy: Record<string, number>;
  add: string[];
  drop: string[];
  flt: string;
  /** Include territories one sea zone away in the "could have taken" list. */
  sea: boolean;
  inc: string;
  incManual: boolean;
  adj: string;
  note: string;
  ans: Record<string, Answer>;
}

/** One convoy disruption row, as typed. victim "" = not chosen yet. */
export interface ConvoyDraft { zone: string; victim: EconId | ""; ipc: string }

export interface Draft {
  key: string;
  used: number;
  lim: number;
  pen: number;
  /** Which of the power's economies pays the overtime penalty. */
  penTo: EconId;
  tried?: boolean;
  econ: Partial<Record<EconId, EconDraft>>;
  /** Convoy disruption to record with this turn (missing on drafts saved by older versions). */
  convoys?: ConvoyDraft[];
}

export const emptyEconDraft = (): EconDraft => ({
  cap: null, spent: "", buy: {}, add: [], drop: [], flt: "", sea: false, inc: "", incManual: false, adj: "", note: "", ans: {},
});

export const newDraft = (doc: GameDoc, used: number, lim: number, pen: number): Draft => {
  const p = currentPower(doc);
  return {
    key: turnId(doc.cur.round, doc.cur.idx), used, lim, pen, penTo: p.econ[0],
    econ: Object.fromEntries(p.econ.map((e) => [e, emptyEconDraft()])),
    convoys: [],
  };
};

const byValueThenName = (a: string, b: string) => TT[b][0] - TT[a][0] || (a < b ? -1 : 1);

export const ownedAfter = (doc: GameDoc, e: EconId, d: EconDraft) =>
  Object.keys(TT).filter((t) => (doc.own[t] === e && !d.drop.includes(t)) || d.add.includes(t));

export const terrTotal = (doc: GameDoc, e: EconId, d: EconDraft) => ownedAfter(doc, e, d).reduce((a, t) => a + TT[t][0], 0);

export const buyTotal = (doc: GameDoc, pid: PowerId, d: EconDraft) => UNITS.reduce((a, [u]) => a + (d.buy[u] || 0) * priceFor(doc, pid, u), 0);

/** Convoy rows that are filled in (zone, victim and a whole number of IPCs). */
export const convoyHits = (draft: Draft): ConvoyHit[] =>
  (draft.convoys ?? []).flatMap((c) => {
    const ipc = Number(c.ipc);
    return c.zone.trim() && c.victim && c.ipc.trim() !== "" && Number.isInteger(ipc) && ipc >= 0 ? [{ zone: c.zone.trim(), victim: c.victim, ipc }] : [];
  });

/** Convoy rows started but not finished. */
export const convoyProblems = (draft: Draft) => (draft.convoys ?? []).length - convoyHits(draft).length;

export interface EconTotals { before: number; spent: number; units: number; tt: number; inc: number; no: number; pen: number; adj: number; cv: number; after: number }

export function econTotals(doc: GameDoc, draft: Draft, e: EconId): EconTotals {
  const d = draft.econ[e]!;
  const before = doc.banks[e] ?? 0, units = buyTotal(doc, powerOfEcon(e).id, d), spent = units + (+d.spent || 0), capOK = d.cap !== false, tt = terrTotal(doc, e, d);
  let no = 0;
  for (const g of NO[e]) for (const o of g.items) {
    const a = d.ans[o.id];
    if (o.kind === "c") no += (+(a ?? 0) || 0) * o.value;
    else if (a === true) no += o.value;
  }
  const inc = capOK ? (d.incManual ? +d.inc || 0 : tt) : 0;
  no = capOK ? no : 0;
  const pen = draft.penTo === e ? draft.pen : 0, adj = +d.adj || 0;
  const cv = convoyHits(draft).filter((c) => c.victim === e).reduce((a, c) => a + c.ipc, 0);
  return { before, spent, units, tt, inc, no, pen, adj, cv, after: before - spent + inc + no - pen + adj - cv };
}

/** Territories next to this economy's (land, optionally one sea zone) that it doesn't hold and that aren't on its own side. */
export function candidates(doc: GameDoc, e: EconId, d: EconDraft) {
  const mine = Object.keys(TT).filter((n) => doc.own[n] === e), side = sideOf(e), out = new Set<string>();
  for (const t of mine) {
    for (const n of ADJ.L[t] || []) out.add(n);
    if (d.sea) for (const n of ADJ.S[t] || []) out.add(n);
  }
  return [...out].filter((n) => TT[n] && doc.own[n] !== e && !d.add.includes(n) && (!side || sideOf(doc.own[n]) !== side)).sort(byValueThenName);
}

export const mine = (doc: GameDoc, e: EconId, d: EconDraft) =>
  Object.keys(TT).filter((n) => doc.own[n] === e || d.add.includes(n)).sort(byValueThenName);

/** Questions still unanswered: capital control plus every objective not already claimed (skipped if the capital is lost). */
export function unanswered(doc: GameDoc, draft: Draft) {
  let n = 0;
  for (const e of currentPower(doc).econ) {
    const d = draft.econ[e]!;
    if (d.cap === null) n++;
    if (d.cap !== false) for (const g of NO[e]) for (const o of g.items) {
      if (o.kind === "o" && doc.claimed[o.id]) continue;
      if (d.ans[o.id] === undefined) n++;
    }
  }
  return n;
}

/** "Doesn't apply" for a group: no for yes/no questions, 0 for counts. */
export function groupDoesNotApply(d: EconDraft, e: EconId, groupIndex: number) {
  for (const o of NO[e][groupIndex].items) d.ans[o.id] = o.kind === "c" ? 0 : false;
}

/**
 * Apply a finished draft: returns the next document (banks, ownership, claims updated, clock moved to the
 * next power) and the turn record. Does not mutate its inputs.
 */
export function applyTurn(docIn: GameDoc, draft: Draft, penaltyOff: boolean, now = Date.now()): { doc: GameDoc; id: string; record: TurnRecord } {
  const doc = structuredClone(docIn);
  const p = currentPower(doc);
  const record: TurnRecord = {
    round: doc.cur.round, idx: doc.cur.idx, power: p.id, used: draft.used, limit: draft.lim, penalty: draft.pen,
    penaltyOff, savedAt: now, econ: {}, onceClaimed: [],
  };
  for (const e of p.econ) {
    const d = draft.econ[e]!, t = econTotals(doc, draft, e);
    const ownBefore: EconTurn["ownBefore"] = {};
    for (const n of [...d.add, ...d.drop]) ownBefore[n] = doc.own[n];
    for (const n of d.drop) if (doc.own[n] === e) doc.own[n] = "?";
    for (const n of d.add) doc.own[n] = e;
    record.econ[e] = {
      before: t.before, spent: t.spent, units: t.units, buy: Object.fromEntries(Object.entries(d.buy).filter(([, v]) => v > 0)),
      income: t.inc, terrIncome: t.tt, captured: d.add, lost: d.drop, ownBefore, objectives: t.no, penalty: t.pen, adj: t.adj,
      ...(t.cv ? { convoy: t.cv } : {}), after: t.after, note: d.note, capital: d.cap, answers: d.ans,
    };
    doc.banks[e] = t.after;
    if (d.cap !== false) doc.income[e] = t.inc;
    for (const g of NO[e]) for (const o of g.items) if (o.kind === "o" && d.ans[o.id] === true) { doc.claimed[o.id] = true; record.onceClaimed.push(o.id); }
  }
  // Convoy losses of economies outside this power come straight off their banks (never below zero).
  const hits = convoyHits(draft);
  if (hits.length) {
    record.convoys = hits;
    for (const h of hits) {
      if (p.econ.includes(h.victim)) continue;
      record.convoyBefore ??= {};
      record.convoyBefore[h.victim] ??= doc.banks[h.victim] ?? 0;
      doc.banks[h.victim] = Math.max(0, (doc.banks[h.victim] ?? 0) - h.ipc);
    }
  }
  const id = turnId(doc.cur.round, doc.cur.idx);
  let idx = doc.cur.idx + 1, round = doc.cur.round;
  if (idx >= POWERS.length) { idx = 0; round++; }
  doc.cur = { ...doc.cur, round, idx, status: "idle", acc: 0, startedAt: 0, toBonus: 0, penOff: false };
  return { doc, id, record };
}

export const lastTurnId = (turns: Record<string, TurnRecord>) => Object.keys(turns).sort().pop();

/** Reverse a saved turn: restore banks, ownership and one-time claims, and put the clock back on that power. */
export function undoTurn(docIn: GameDoc, t: TurnRecord): GameDoc {
  const doc = structuredClone(docIn);
  for (const [e, v] of Object.entries(t.econ) as [EconId, EconTurn][]) {
    doc.banks[e] = v.before;
    for (const [n, o] of Object.entries(v.ownBefore || {})) doc.own[n] = o;
  }
  for (const [e, b] of Object.entries(t.convoyBefore ?? {}) as [EconId, number][]) doc.banks[e] = b;
  for (const k of t.onceClaimed || []) delete doc.claimed[k];
  doc.cur = { ...doc.cur, round: t.round, idx: t.idx, status: "idle", acc: 0, startedAt: 0, toBonus: 0, penOff: false };
  return doc;
}

export interface ConvoyEntry extends ConvoyHit { by: PowerId; round: number }

/**
 * Convoy disruption recorded since this power's previous turn, that turn included: what it disrupted last
 * time (to check the ships are still there) and what others did to it.
 */
export function recentConvoys(turns: Record<string, TurnRecord>, round: number, idx: number) {
  const from = turnId(round - 1, idx), to = turnId(round, idx), pid = POWERS[idx].id, mine = POWERS[idx].econ;
  const all: ConvoyEntry[] = Object.keys(turns).filter((k) => k >= from && k < to).sort()
    .flatMap((k) => (turns[k].convoys ?? []).map((c) => ({ ...c, by: turns[k].power, round: turns[k].round })));
  return {
    byMe: all.filter((c) => c.by === pid && !mine.includes(c.victim)),
    againstMe: all.filter((c) => mine.includes(c.victim) && c.by !== pid),
  };
}
