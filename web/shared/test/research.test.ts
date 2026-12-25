import { describe, expect, it } from "vitest";
import {
  CONVOY_ZONES, DEFAULT_SETTINGS, POWERS, TECH, TECH_CHARTS, TT, applyTurn, convoyProblems, convoyZoneValue, econTotals, freshGame,
  groupDoesNotApply, newDraft, normalize, priceFor, recentConvoys, undoTurn, type Draft, type GameDoc, type TurnRecord,
} from "../src";
import { splitTextPages } from "../../admin/src/rulebookText";

const game = () => freshGame("Test", DEFAULT_SETTINGS);

/** Answer everything for the current power so the turn can be saved. */
function ready(doc: GameDoc, d: Draft) {
  for (const e of POWERS[doc.cur.idx].econ) {
    const x = d.econ[e]!;
    x.cap = true;
    for (let i = 0; i < 6; i++) try { groupDoesNotApply(x, e, i); } catch { break; }
  }
  return d;
}

describe("research data", () => {
  it("has the two charts of six breakthroughs", () => {
    expect(TECH_CHARTS.map((c) => c.techs.length)).toEqual([6, 6]);
    expect(TECH.shipyards).toEqual({ name: "Improved Shipyards", chart: "Air & Naval" });
    expect(TECH.warBonds.chart).toBe("Land & Production");
  });
  it("convoy zones name real territories", () => {
    expect(Object.keys(CONVOY_ZONES)).toHaveLength(34);
    for (const ts of Object.values(CONVOY_ZONES)) for (const t of ts) expect(TT[t], t).toBeDefined();
  });
  it("older games get an empty breakthrough list", () => {
    const doc = game();
    delete doc.tech;
    expect(normalize(doc).tech).toEqual({});
  });
});

describe("Improved Shipyards", () => {
  it("prices ships for that power only", () => {
    const doc = game();
    doc.tech = { GER: [{ id: "shipyards", round: 2 }] };
    expect(priceFor(doc, "GER", "Battleship")).toBe(17);
    expect(priceFor(doc, "GER", "Submarine")).toBe(5);
    expect(priceFor(doc, "GER", "Tank")).toBe(6);
    expect(priceFor(doc, "ITA", "Battleship")).toBe(20);
  });
  it("applies in the collect step", () => {
    const doc = game();
    doc.tech = { GER: [{ id: "shipyards", round: 1 }] };
    const d = ready(doc, newDraft(doc, 0, 900, 0));
    d.econ.GER!.buy = { Destroyer: 2 };
    expect(econTotals(doc, d, "GER").units).toBe(14);
  });
});

describe("convoy disruption", () => {
  it("takes enemy losses off their bank, and undo puts them back", () => {
    const doc = game(), d = ready(doc, newDraft(doc, 0, 900, 0));
    d.convoys = [{ zone: "109", victim: "UKE", ipc: "4" }, { zone: "125", victim: "UKE", ipc: "2" }];
    expect(convoyProblems(d)).toBe(0);
    const { doc: next, record } = applyTurn(doc, d, false, 1);
    expect(next.banks.UKE).toBe(28 - 6);
    expect(record.convoys).toEqual([{ zone: "109", victim: "UKE", ipc: 4 }, { zone: "125", victim: "UKE", ipc: 2 }]);
    expect(record.convoyBefore).toEqual({ UKE: 28 });
    expect(next.banks.GER).toBe(30 + 30); // the attacker's own total is unchanged
    expect(undoTurn(next, record).banks.UKE).toBe(28);
  });
  it("never takes a bank below zero", () => {
    const doc = game();
    doc.banks.ANZ = 3;
    const d = ready(doc, newDraft(doc, 0, 900, 0));
    d.convoys = [{ zone: "62", victim: "ANZ", ipc: "5" }];
    expect(applyTurn(doc, d, false).doc.banks.ANZ).toBe(0);
  });
  it("a loss for the current power comes off its own total", () => {
    const doc = game();
    doc.cur.idx = 5; // UK
    const d = ready(doc, newDraft(doc, 0, 900, 0));
    d.convoys = [{ zone: "109", victim: "UKE", ipc: "3" }];
    const t = econTotals(doc, d, "UKE");
    expect(t.cv).toBe(3);
    expect(t.after).toBe(28 + 28 - 3);
    const { record } = applyTurn(doc, d, false);
    expect(record.econ.UKE!.convoy).toBe(3);
    expect(record.convoyBefore).toBeUndefined();
  });
  it("flags unfinished rows", () => {
    const doc = game(), d = newDraft(doc, 0, 900, 0);
    d.convoys = [{ zone: "109", victim: "", ipc: "2" }, { zone: "", victim: "UKE", ipc: "1" }, { zone: "109", victim: "UKE", ipc: "1.5" }];
    expect(convoyProblems(d)).toBe(3);
  });
  it("shows what the victim holds on the zone", () => {
    expect(convoyZoneValue(game(), "109", "UKE")).toBe(TT["United Kingdom"][0] + TT["Scotland"][0]);
  });
  it("reminds a power of last turn's disruption and of losses since", () => {
    const rec = (round: number, idx: number, convoys: TurnRecord["convoys"]) =>
      ({ round, idx, power: POWERS[idx].id, convoys } as TurnRecord);
    const turns: Record<string, TurnRecord> = {
      "001-0": rec(1, 0, [{ zone: "109", victim: "UKE", ipc: 4 }]),
      "001-5": rec(1, 5, [{ zone: "97", victim: "ITA", ipc: 2 }]),
      "002-0": rec(2, 0, [{ zone: "109", victim: "UKE", ipc: 3 }]),
    };
    expect(recentConvoys(turns, 2, 5)).toMatchObject({
      byMe: [{ zone: "97", victim: "ITA", by: "UK" }],
      againstMe: [{ zone: "109", victim: "UKE", ipc: 3, by: "GER", round: 2 }],
    });
    expect(recentConvoys(turns, 2, 0).byMe).toMatchObject([{ zone: "109", round: 1 }]);
  });
});

describe("rulebook text", () => {
  it("splits at form feeds, keeping page numbers", () => {
    expect(splitTextPages("Page one\fPage two\f\fPage four")).toEqual([
      { number: 1, text: "Page one" }, { number: 2, text: "Page two" }, { number: 4, text: "Page four" },
    ]);
  });
  it("chunks plain text at paragraph breaks", () => {
    const text = Array.from({ length: 10 }, (_, i) => `Paragraph ${i} ` + "x".repeat(900)).join("\n\n");
    const pages = splitTextPages(text, 2000);
    expect(pages.length).toBe(5);
    expect(pages.every((p) => p.text.length <= 2000)).toBe(true);
    expect(pages.map((p) => p.text).join("\n\n")).toBe(text);
  });
});
