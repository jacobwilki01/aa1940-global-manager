import { describe, expect, it } from "vitest";
import {
  DEFAULT_SETTINGS, ECON, TT, applyTurn, candidates, econTotals, fmt, freshGame, groupDoesNotApply, lastTurnId, limitSec,
  newDraft, penaltyFor, turnId, unanswered, undoTurn, type EconId,
} from "../src";

const game = () => freshGame("Test", DEFAULT_SETTINGS);

describe("data", () => {
  it("territory values add up to the Second Edition starting incomes", () => {
    const sums: Record<string, number> = {};
    for (const [v, o] of Object.values(TT)) sums[o] = (sums[o] ?? 0) + v;
    for (const e of Object.keys(ECON) as EconId[]) expect(sums[e], e).toBe(ECON[e].start);
  });
});

describe("clock rules (same numbers as the Vercel app)", () => {
  it("limits: round 1 +50%, from round 5 x0.67, plus timeout", () => {
    expect(limitSec(DEFAULT_SETTINGS, "GER", 1)).toBe(1350);
    expect(limitSec(DEFAULT_SETTINGS, "GER", 2)).toBe(900);
    expect(limitSec(DEFAULT_SETTINGS, "GER", 5)).toBe(603);
    expect(limitSec(DEFAULT_SETTINGS, "CHN", 2, 300)).toBe(480);
  });
  it("penalty: 1 IPC per started minute after 60 s grace, unless waived", () => {
    expect(penaltyFor(DEFAULT_SETTINGS, 60)).toBe(0);
    expect(penaltyFor(DEFAULT_SETTINGS, 61)).toBe(1);
    expect(penaltyFor(DEFAULT_SETTINGS, 181)).toBe(3);
    expect(penaltyFor(DEFAULT_SETTINGS, 181, true)).toBe(0);
  });
  it("formats time and turn ids", () => {
    expect(fmt(75)).toBe("1:15");
    expect(fmt(-5)).toBe("+0:05");
    expect(turnId(3, 5)).toBe("003-5");
  });
});

describe("collect income", () => {
  it("G1: 3 tanks, trade objective, no other objectives -> bank 47", () => {
    const doc = game(), d = newDraft(doc, 100, 1350, 0), g = d.econ.GER!;
    g.cap = true; g.buy.Tank = 3; g.ans.g_trade = true;
    groupDoesNotApply(g, "GER", 1); groupDoesNotApply(g, "GER", 2);
    expect(unanswered(doc, d)).toBe(0);
    const t = econTotals(doc, d, "GER");
    expect(t).toMatchObject({ before: 30, spent: 18, inc: 30, no: 5, after: 47 });

    const { doc: next, id, record } = applyTurn(doc, d, false, 1);
    expect(id).toBe("001-0");
    expect(next.banks.GER).toBe(47);
    expect(next.income.GER).toBe(30);
    expect(next.cur).toMatchObject({ round: 1, idx: 1, status: "idle" });
    expect(record.econ.GER).toMatchObject({ buy: { Tank: 3 }, objectives: 5, after: 47 });
    expect(doc.banks.GER).toBe(30); // input untouched
  });

  it("no capital: no income or objectives, and objective questions are skipped", () => {
    const doc = game(), d = newDraft(doc, 0, 900, 0);
    d.econ.GER!.cap = false;
    expect(unanswered(doc, d)).toBe(0);
    expect(econTotals(doc, d, "GER").after).toBe(30);
  });

  it("captures and losses move ownership; undo restores it, the bank and one-time claims", () => {
    let doc = game();
    doc.cur.idx = 1; // USSR
    const d = newDraft(doc, 0, 600, 2), u = d.econ.USSR!;
    u.cap = true; u.add.push("Poland"); u.drop.push("Archangel");
    u.ans.s_conv = false; u.ans.s_terr = "1"; u.ans.s_ber = true;
    const before = structuredClone(doc);
    const { doc: next, record } = applyTurn(doc, d, false);
    expect(next.own.Poland).toBe("USSR");
    expect(next.own.Archangel).toBe("?");
    expect(next.claimed.s_ber).toBe(true);
    // 37 + (37 - 1 Archangel + 2 Poland) + 3 + 10 - 2 penalty
    expect(next.banks.USSR).toBe(37 + 38 + 13 - 2);
    doc = undoTurn(next, record);
    expect(doc.own.Poland).toBe(before.own.Poland);
    expect(doc.own.Archangel).toBe("USSR");
    expect(doc.banks.USSR).toBe(37);
    expect(doc.claimed.s_ber).toBeUndefined();
    expect(doc.cur.idx).toBe(1);
  });

  it("UK has two economies and the penalty goes to the one picked", () => {
    const doc = game();
    doc.cur.idx = 5;
    const d = newDraft(doc, 0, 900, 3);
    expect(Object.keys(d.econ)).toEqual(["UKE", "UKP"]);
    d.penTo = "UKP";
    expect(econTotals(doc, d, "UKE").pen).toBe(0);
    expect(econTotals(doc, d, "UKP").pen).toBe(3);
  });

  it("could-have-taken lists enemy neighbours only, by value", () => {
    const doc = game(), d = newDraft(doc, 0, 0, 0), c = candidates(doc, "GER", d.econ.GER!);
    expect(c).toContain("France");
    expect(c.every((n) => ECON[doc.own[n] as EconId]?.side !== "Axis")).toBe(true);
    expect(TT[c[0]][0]).toBeGreaterThanOrEqual(TT[c[c.length - 1]][0]);
  });

  it("last turn id sorts by round then power", () => {
    expect(lastTurnId({ "001-8": {} as never, "002-0": {} as never, "001-3": {} as never })).toBe("002-0");
  });
});
