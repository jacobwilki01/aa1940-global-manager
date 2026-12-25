// Game data plus the clock and penalty rules, ported from vercel-app/public/shared.js.
import territoriesJson from "./data/territories.json";
import bordersJson from "./data/borders.json";
import { ECON, NO, POWERS, UNITS } from "./data/gameData";
import { CONVOY_ZONES, SHIPYARD_COSTS, TECH, TECH_CHARTS, type TechId } from "./data/research";
import type { Breakthrough, ClockState, EconId, GameDoc, Owner, PowerId, Settings, Side } from "./types";

export { ECON, NO, POWERS, UNITS, CONVOY_ZONES, SHIPYARD_COSTS, TECH, TECH_CHARTS };
export type { TechId };

/** Territory name -> [IPC value, starting owner]. From the TripleA Global 1940 2nd Edition map. */
export const TT = territoriesJson as unknown as Record<string, [number, Owner]>;
/** L: land neighbours. S: territories one sea zone away. */
export const ADJ = bordersJson as unknown as { L: Record<string, string[]>; S: Record<string, string[]> };

export const ECON_IDS = Object.keys(ECON) as EconId[];
export const OWNER_NAMES: Record<string, string> = { DUT: "the Dutch", NEU: "neutral", "?": "the enemy" };
export const ownerName = (o: Owner | undefined) => (o && o in ECON ? ECON[o as EconId].name : OWNER_NAMES[o ?? "?"] ?? "the enemy");
export const sideOf = (o: Owner | undefined): Side | "" => (o && o in ECON ? ECON[o as EconId].side : o === "DUT" ? "Allies" : "");

export const initOwn = (): Record<string, Owner> => Object.fromEntries(Object.entries(TT).map(([n, [, o]]) => [n, o]));

export const DEFAULT_SETTINGS: Settings = {
  lim: Object.fromEntries(POWERS.map((p) => [p.id, p.limit])) as Record<PowerId, number>,
  grace: 60, r1: 150, lateFrom: 5, late: 67, ppm: 1, tos: 1, tolen: 5,
  nopen: {},
  costs: Object.fromEntries(UNITS),
  start: Object.fromEntries(ECON_IDS.map((e) => [e, ECON[e].start])) as Record<EconId, number>,
};

/** Seconds allowed for a power's turn this round, including any timeout bonus. */
export const limitSec = (s: Settings, pid: PowerId, round: number, toBonus = 0) =>
  Math.round(s.lim[pid] * 60 * (round === 1 ? s.r1 / 100 : 1) * (round >= s.lateFrom ? s.late / 100 : 1)) + (toBonus || 0);

/** IPC penalty for being overSec seconds over the limit. */
export const penaltyFor = (s: Settings, overSec: number, off = false) =>
  !off && overSec > s.grace ? Math.ceil((overSec - s.grace) / 60) * s.ppm : 0;

/** m:ss; negative values (time left) are shown with a "+" for over time, as on the original clock. */
export const fmt = (sec: number) => {
  const a = Math.abs(Math.round(sec));
  return (sec < 0 ? "+" : "") + Math.floor(a / 60) + ":" + String(a % 60).padStart(2, "0");
};

/** Turn record id: zero-padded round and power index, e.g. "003-5". Sorts in play order. */
export const turnId = (round: number, idx: number) => String(round).padStart(3, "0") + "-" + idx;

export const unitCost = (s: Settings | undefined, unit: string) =>
  s?.costs?.[unit] ?? Object.fromEntries(UNITS)[unit] ?? 0;

export const powerOfEcon = (e: EconId) => POWERS.find((p) => p.econ.includes(e))!;

/** A power's breakthroughs, oldest first. */
export const techOf = (doc: GameDoc | undefined, pid: PowerId): Breakthrough[] => doc?.tech?.[pid] ?? [];
export const hasTech = (doc: GameDoc | undefined, pid: PowerId, t: TechId) => techOf(doc, pid).some((b) => b.id === t);

/** What a unit costs this power: the game's shop price, or the Improved Shipyards price if it has that. */
export const priceFor = (doc: GameDoc | undefined, pid: PowerId, unit: string) =>
  hasTech(doc, pid, "shipyards") && SHIPYARD_COSTS[unit] !== undefined ? SHIPYARD_COSTS[unit] : unitCost(doc?.settings, unit);

/** IPC value of the victim's territories touching a convoy zone (shown as a guide, not enforced). */
export const convoyZoneValue = (doc: GameDoc, zone: string, victim: EconId) =>
  (CONVOY_ZONES[zone] ?? []).filter((t) => doc.own[t] === victim).reduce((a, t) => a + (TT[t]?.[0] ?? 0), 0);

/** Milliseconds used on the current turn's clock. */
export const elapsedMs = (c: ClockState, now = Date.now()) => c.acc + (c.status === "run" ? now - c.startedAt : 0);

export const currentPower = (doc: GameDoc) => POWERS[doc.cur.idx];

/** Penalties are off for the current turn: waived this turn, or never charged to this power (Settings). */
export const penaltiesOff = (doc: GameDoc) => !!(doc.settings.nopen?.[currentPower(doc).id] || doc.cur.penOff);

export function freshGame(name: string, settings: Settings): GameDoc {
  const s = structuredClone(settings);
  return {
    name, createdAt: Date.now(), settings: s,
    banks: structuredClone(s.start), income: structuredClone(s.start), claimed: {}, own: initOwn(),
    cur: { round: 1, idx: 0, status: "idle", acc: 0, startedAt: 0, toBonus: 0, tosUsed: { Axis: 0, Allies: 0 }, toRound: 1 },
    tech: {},
  };
}

/** Fill in fields that older documents (from the Vercel/claude.ai versions) may lack. */
export function normalize(doc: GameDoc): GameDoc {
  doc.own ??= initOwn();
  doc.settings.nopen ??= {};
  doc.settings.costs ??= Object.fromEntries(UNITS);
  doc.claimed ??= {};
  doc.cur.tosUsed ??= { Axis: 0, Allies: 0 };
  doc.tech ??= {};
  return doc;
}
