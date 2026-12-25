const fs = require("fs"), vm = require("vm");
const [src, out] = process.argv.slice(2);
const ctx = {}; vm.createContext(ctx);
vm.runInContext(fs.readFileSync(src, "utf8") + "\n;globalThis.__x = {ECON, POWERS, NO, TT, UNITS, ADJ};", ctx);
const x = ctx.__x;
fs.writeFileSync(out + "/territories.json", JSON.stringify(x.TT));
fs.writeFileSync(out + "/borders.json", JSON.stringify(x.ADJ));
const j = v => JSON.stringify(v, null, 1);
// NO: [heading, [[id, text, value, kind?]]] -> objects
const no = Object.fromEntries(Object.entries(x.NO).map(([e, groups]) => [e, groups.map(([heading, items]) => ({heading, items: items.map(([id, text, value, kind]) => ({id, text, value, kind: kind || "y"}))}))]));
const econ = Object.fromEntries(Object.entries(x.ECON).map(([k, v]) => [k, {name: v.n, color: v.c, side: v.side, start: v.start}]));
const powers = x.POWERS.map(p => ({id: p.id, name: p.n, econ: p.e, limit: p.lim}));
fs.writeFileSync(out + "/gameData.ts", `// Generated from vercel-app/public/shared.js (Global 1940 Second Edition). Do not edit by hand:
// regenerate with web/scripts/gen-data.cjs if the source data changes.
import type { EconInfo, EconId, Power, ObjectiveGroup } from "../types";

export const ECON: Record<EconId, EconInfo> = ${j(econ)};

/** Turn order: Germany, USSR, Japan, USA, China, UK (two economies), Italy, ANZAC, France. */
export const POWERS: Power[] = ${j(powers)};

/** National objectives. kind: y = yes/no, c = count x value, o = one time only. */
export const NO: Record<EconId, ObjectiveGroup[]> = ${j(no)};

/** Second Edition shop prices (IPC). */
export const UNITS: [string, number][] = ${JSON.stringify(x.UNITS)};
`);
console.log(Object.keys(x.TT).length, "territories");
