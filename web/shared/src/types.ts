// Shapes shared by the admin panel, the player panel and the .NET API.
// The API stores the game document and turn records as opaque JSON, so these types are the contract.

export type EconId = "GER" | "USSR" | "JAP" | "USA" | "CHN" | "UKE" | "UKP" | "ITA" | "ANZ" | "FRA";
export type PowerId = "GER" | "USSR" | "JAP" | "USA" | "CHN" | "UK" | "ITA" | "ANZ" | "FRA";
export type Side = "Axis" | "Allies";
/** Territory owner: an economy, the Dutch, a neutral, or "?" (lost to an unknown enemy). */
export type Owner = EconId | "DUT" | "NEU" | "?";

export interface EconInfo { name: string; color: string; side: Side; start: number }
export interface Power { id: PowerId; name: string; econ: EconId[]; limit: number }
export type ObjectiveKind = "y" | "c" | "o";
export interface Objective { id: string; text: string; value: number; kind: ObjectiveKind }
export interface ObjectiveGroup { heading: string; items: Objective[] }

export interface Settings {
  /** Turn limit in minutes per power. */
  lim: Record<PowerId, number>;
  /** Seconds over the limit before penalties start. */
  grace: number;
  /** Round 1 allowance, % of the normal limit. */
  r1: number;
  /** Later rounds start at this round. */
  lateFrom: number;
  /** Later-round allowance, % of the normal limit. */
  late: number;
  /** IPC penalty per started minute after grace. */
  ppm: number;
  /** Timeouts per side per round. */
  tos: number;
  /** Timeout length in minutes. */
  tolen: number;
  /** Powers that are never penalized. */
  nopen: Partial<Record<PowerId, boolean>>;
  /** Shop prices. */
  costs: Record<string, number>;
  /** Starting treasuries for new games. */
  start: Record<EconId, number>;
}

export type ClockStatus = "idle" | "run" | "pause";
export interface ClockState {
  round: number;
  /** Index into POWERS. */
  idx: number;
  status: ClockStatus;
  /** Milliseconds used before the current run started. */
  acc: number;
  /** Epoch ms when the clock last started running. */
  startedAt: number;
  /** Seconds added by a timeout this turn. */
  toBonus: number;
  tosUsed: Record<Side, number>;
  toRound: number;
  /** Penalties waived for this turn. */
  penOff?: boolean;
}

import type { TechId } from "./data/research";

/** A research breakthrough a power has made. */
export interface Breakthrough { id: TechId; round: number }

/** Convoy disruption recorded in a turn: the victim economy loses ipc from its bank. */
export interface ConvoyHit { zone: string; victim: EconId; ipc: number }

export interface GameDoc {
  name: string;
  createdAt: number;
  updatedAt?: number;
  settings: Settings;
  banks: Record<EconId, number>;
  income: Record<EconId, number>;
  /** One-time objectives already claimed. */
  claimed: Record<string, boolean>;
  own: Record<string, Owner>;
  cur: ClockState;
  /** Breakthroughs per power (missing on games from older versions). */
  tech?: Partial<Record<PowerId, Breakthrough[]>>;
}

export type Answer = boolean | number | string | undefined;

export interface EconTurn {
  before: number;
  spent: number;
  units: number;
  buy: Record<string, number>;
  income: number;
  terrIncome: number;
  captured: string[];
  lost: string[];
  ownBefore: Record<string, Owner>;
  objectives: number;
  penalty: number;
  adj: number;
  /** IPCs this economy lost to convoy disruption recorded on its own turn. */
  convoy?: number;
  after: number;
  note: string;
  capital: boolean | null;
  answers: Record<string, Answer>;
}

export interface TurnRecord {
  round: number;
  idx: number;
  power: PowerId;
  used: number;
  limit: number;
  penalty: number;
  penaltyOff: boolean;
  savedAt: number;
  econ: Partial<Record<EconId, EconTurn>>;
  onceClaimed: string[];
  /** Convoy disruption recorded this turn. */
  convoys?: ConvoyHit[];
  /** Banks of victims outside this power, before the convoy losses (for undo). */
  convoyBefore?: Partial<Record<EconId, number>>;
}

/** What GET /api/games/{id} returns. */
export interface GameState {
  id: string;
  rev: number;
  doc: GameDoc;
  turns: Record<string, TurnRecord>;
}

export interface GameSummary { id: string; name: string; createdAt: number }
