import { useEffect, useState } from "react";
import {
  CONVOY_ZONES, ECON, ECON_IDS, NO, POWERS, SHIPYARD_COSTS, TECH, TT, UNITS, candidates, convoyProblems, convoyZoneValue, currentPower, econTotals,
  elapsedMs, fmt, groupDoesNotApply, hasTech, limitSec, mine, newDraft, ownedAfter, ownerName, penaltiesOff, penaltyFor, powerOfEcon,
  priceFor, recentConvoys, sideOf, techOf, turnId, unanswered,
  type ConvoyDraft, type Draft, type EconDraft, type EconId, type GameDoc, type GameState,
} from "@aa40/shared";
import { Modal } from "./Modal";

interface Props {
  state: GameState;
  draft: Draft | null;
  setDraft: (d: Draft | null) => void;
  mutate: (fn: (doc: GameDoc) => void) => void;
  onClose: () => void;
  onSave: (d: Draft) => void;
}

/** The collect-income step: purchases, territories, capital and every national objective question. */
export function Collect({ state, draft, setDraft, mutate, onClose, onSave }: Props) {
  const { doc } = state, p = currentPower(doc), key = turnId(doc.cur.round, doc.cur.idx);
  const [warn, setWarn] = useState("");

  // Open: keep an unfinished draft for this turn, refresh its time and penalty.
  useEffect(() => {
    const lim = limitSec(doc.settings, p.id, doc.cur.round, doc.cur.toBonus), used = Math.round(elapsedMs(doc.cur) / 1000);
    const pen = penaltyFor(doc.settings, Math.max(0, used - lim), penaltiesOff(doc));
    const base = draft && draft.key === key ? draft : newDraft(doc, used, lim, pen);
    setDraft({ ...base, used, lim, pen });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  if (!draft || draft.key !== key) return null;
  const off = penaltiesOff(doc), neverPen = !!doc.settings.nopen[p.id];

  const edit = (e: EconId, fn: (d: EconDraft) => void) => {
    const next = structuredClone(draft);
    fn(next.econ[e]!);
    setDraft(next);
  };
  const toggleWaive = () => {
    mutate((d) => { d.cur.penOff = !d.cur.penOff; });
    setDraft({ ...draft, pen: penaltyFor(doc.settings, Math.max(0, draft.used - draft.lim), !off) });
  };
  const save = () => {
    const n = unanswered(doc, draft);
    if (n) { setDraft({ ...draft, tried: true }); setWarn(`${n} question${n > 1 ? "s" : ""} still need an answer (or press Doesn't apply).`); return; }
    const c = convoyProblems(draft);
    if (c) { setDraft({ ...draft, tried: true }); setWarn(`${c} convoy row${c > 1 ? "s are" : " is"} not finished: give the sea zone, who loses and the IPCs, or remove the row.`); return; }
    onSave(draft);
  };
  const setConvoys = (fn: (c: ConvoyDraft[]) => ConvoyDraft[]) => setDraft({ ...draft, convoys: fn(structuredClone(draft.convoys ?? [])) });
  const techs = techOf(doc, p.id), recent = recentConvoys(state.turns, doc.cur.round, doc.cur.idx);

  return (
    <Modal open title={`${p.name}: collect income`} onClose={onClose}>
      <p className="note">Round {doc.cur.round}. Turn took {fmt(draft.used)} of {fmt(draft.lim)} (dice pauses excluded). Overtime penalty: {draft.pen} IPC.</p>
      {(techs.length > 0 || recent.byMe.length > 0 || recent.againstMe.length > 0) && (
        <div className="remind" data-testid="collect-remind">
          <b>Reminders</b>
          <ul>
            {techs.length > 0 && <li>Breakthroughs: {techs.map((b) => TECH[b.id].name).join(", ")}. Check whether any of them changes this turn.
              {hasTech(doc, p.id, "warBonds") && " Enter War Bonds IPCs under Other (+/−)."}
              {hasTech(doc, p.id, "shipyards") && " Purchases below use Improved Shipyards prices."}</li>}
            {recent.byMe.length > 0 && <li>Last turn {p.name} disrupted convoys in {recent.byMe.map((c) => `SZ ${c.zone} (${ECON[c.victim].name} −${c.ipc})`).join(", ")}.
              If your warships are still there, record this turn's disruption below.</li>}
            {recent.againstMe.length > 0 && <li>Convoy losses since {p.name}'s last turn: {recent.againstMe.map((c) => `SZ ${c.zone}, ${ECON[c.victim].name} −${c.ipc} (${POWERS.find((x) => x.id === c.by)?.name}'s turn, round ${c.round})`).join("; ")}. Already taken off the bank.</li>}
          </ul>
        </div>
      )}
      {p.econ.map((e) => <EconCard key={e} e={e} doc={doc} draft={draft} edit={edit} multi={p.econ.length > 1}
        onPenTo={() => setDraft({ ...draft, penTo: e })} />)}
      <Convoys doc={doc} draft={draft} setConvoys={setConvoys} />
      <label className="note row">
        <input type="checkbox" checked={off} disabled={neverPen} onChange={toggleWaive} /> Waive the overtime penalty for this turn
        {neverPen ? ` (penalties are off for ${p.name} in Settings)` : ""}
      </label>
      <p className="warn" role="alert">{warn}</p>
      <div className="foot"><button type="button" onClick={onClose}>Back to the clock</button><button type="button" className="save" onClick={save}>Save turn</button></div>
    </Modal>
  );
}

function EconCard({ e, doc, draft, edit, multi, onPenTo }: {
  e: EconId; doc: GameDoc; draft: Draft; multi: boolean; onPenTo: () => void; edit: (e: EconId, fn: (d: EconDraft) => void) => void;
}) {
  const d = draft.econ[e]!, t = econTotals(doc, draft, e), miss = (v: unknown) => v === undefined && draft.tried;
  const [search, setSearch] = useState("");
  const f = d.flt.toLowerCase(), match = (n: string) => !f || n.toLowerCase().includes(f);
  const mineList = mine(doc, e, d).filter(match), cand = candidates(doc, e, d).filter(match);
  const addable = Object.keys(TT).filter((n) => doc.own[n] !== e && !d.add.includes(n));
  const pid = powerOfEcon(e).id, yards = hasTech(doc, pid, "shipyards");

  const onSearch = (v: string) => {
    const n = v.trim();
    if (TT[n] && doc.own[n] !== e && !d.add.includes(n)) { edit(e, (x) => x.add.push(n)); setSearch(""); } else setSearch(v);
  };
  const toggleOwned = (n: string, checked: boolean) => edit(e, (x) => {
    if (x.add.includes(n)) { if (!checked) x.add = x.add.filter((y) => y !== n); }
    else x.drop = checked ? x.drop.filter((y) => y !== n) : [...x.drop, n];
  });

  return (
    <div className="econ">
      <h3><span>{ECON[e].name}</span><span className="note">Bank before: {t.before}</span></h3>
      <div className={"q" + (d.cap === null && draft.tried ? " miss" : "")}>
        <span>Does {ECON[e].name} control its capital? <small className="note">No capital, no income.</small></span>
        <YesNo value={d.cap} onChange={(v) => edit(e, (x) => { x.cap = v; })} />
      </div>

      <h4>Purchases <span className="note">{t.units} IPC in units</span></h4>
      <div className="buy">
        {UNITS.map(([u]) => (
          <div key={u}><span>{u} <small className="note">{priceFor(doc, pid, u)}{yards && SHIPYARD_COSTS[u] !== undefined ? " (Improved Shipyards)" : ""}</small></span>
            <span className="st">
              <button type="button" aria-label={`One fewer ${u}`} onClick={() => edit(e, (x) => { x.buy[u] = Math.max(0, (x.buy[u] || 0) - 1); })}>−</button>
              <b>{d.buy[u] || 0}</b>
              <button type="button" aria-label={`One more ${u}`} data-buy={`${e}|${u}`} onClick={() => edit(e, (x) => { x.buy[u] = (x.buy[u] || 0) + 1; })}>+</button>
            </span></div>
        ))}
      </div>

      <h4>Territories <span className="note">{ownedAfter(doc, e, d).length} held, {t.tt} IPC</span></h4>
      <div className="f2" style={{ marginTop: 0 }}>
        <label>Search all territories<input type="text" list={`dl_${e}`} placeholder="Type a territory name" autoComplete="off" value={search} onChange={(ev) => onSearch(ev.target.value)} /></label>
        <label>Filter your list<input type="text" placeholder="Filter" autoComplete="off" value={d.flt} onChange={(ev) => edit(e, (x) => { x.flt = ev.target.value; })} /></label>
      </div>
      <datalist id={`dl_${e}`}>{addable.map((n) => <option key={n} value={n}>{TT[n][0]} IPC, held by {ownerName(doc.own[n])}</option>)}</datalist>
      <div className="olist">
        <h5>Your territories <small className="note">untick any you lost</small></h5>
        {mineList.length ? mineList.map((n) => (
          <label key={n} className={d.add.includes(n) ? "new" : ""}>
            <input type="checkbox" checked={!d.drop.includes(n)} onChange={(ev) => toggleOwned(n, ev.target.checked)} /> {n}{" "}
            <small className="note">{TT[n][0]}{d.add.includes(n) ? " · captured" : ""}</small>
          </label>
        )) : <p className="note">No territories match.</p>}
        <h5>Could have taken this round <small className="note">{cand.length} next to your territories</small></h5>
        {cand.length ? cand.map((n) => (
          <label key={n}><input type="checkbox" checked={false} onChange={() => edit(e, (x) => { x.add.push(n); })} /> {n} <small className="note">{TT[n][0]} · {ownerName(doc.own[n])}</small></label>
        )) : <p className="note">None{f ? " match the filter" : ""}.</p>}
        <label className="note sea"><input type="checkbox" checked={d.sea} onChange={(ev) => edit(e, (x) => { x.sea = ev.target.checked; })} /> Include territories one sea zone away (amphibious)</label>
      </div>
      <p className="note">Tick what you took, untick what you lost. If a territory is missing, add it with the search box. The list carries over to your next turn.</p>

      <div className="f2">
        <label>Other spending (repairs etc.)<input type="number" inputMode="numeric" min={0} value={d.spent} onChange={(ev) => edit(e, (x) => { x.spent = ev.target.value; })} /></label>
        <label>Territory income {d.incManual
          ? <button type="button" className="mini" onClick={() => edit(e, (x) => { x.incManual = false; })}>use {t.tt}</button>
          : "(from the list)"}
          <input type="number" inputMode="numeric" min={0} value={d.incManual ? d.inc : t.tt} onChange={(ev) => edit(e, (x) => { x.inc = ev.target.value; x.incManual = true; })} /></label>
        <label>Other (+/−): loot, War Bonds<input type="number" inputMode="numeric" value={d.adj} onChange={(ev) => edit(e, (x) => { x.adj = ev.target.value; })} /></label>
        <label>Note<input type="text" maxLength={80} value={d.note} onChange={(ev) => edit(e, (x) => { x.note = ev.target.value; })} /></label>
      </div>

      {NO[e].length ? <h4>National objectives</h4> : <p className="note">{ECON[e].name} has no national objectives.</p>}
      {NO[e].map((g, gi) => (
        <div className="grp" key={g.heading}>
          <h4>{g.heading}<button type="button" onClick={() => edit(e, (x) => groupDoesNotApply(x, e, gi))}>Doesn't apply</button></h4>
          {g.items.map((o) => {
            if (o.kind === "o" && doc.claimed[o.id]) return <div className="q" key={o.id}><span>{o.text} <small className="note">(already claimed)</small></span><span /></div>;
            const a = d.ans[o.id];
            return o.kind === "c" ? (
              <div className={"q" + (miss(a) ? " miss" : "")} key={o.id}>
                <label htmlFor={`q_${e}_${o.id}`}>{o.text}</label>
                <input id={`q_${e}_${o.id}`} type="number" inputMode="numeric" min={0} max={40} value={a === undefined ? "" : String(a)}
                  onChange={(ev) => edit(e, (x) => { x.ans[o.id] = ev.target.value === "" ? undefined : ev.target.value; })} />
              </div>
            ) : (
              <div className={"q" + (miss(a) ? " miss" : "")} key={o.id}>
                <span>{o.text} <b>+{o.value}</b></span>
                <YesNo value={a === undefined ? null : a === true} onChange={(v) => edit(e, (x) => { x.ans[o.id] = v; })} />
              </div>
            );
          })}
        </div>
      ))}

      {multi && <label className="note row"><input type="radio" name="penTo" checked={draft.penTo === e} onChange={onPenTo} /> Charge the overtime penalty here</label>}
      <div className="total">
        <span>{t.before} − {t.spent} spent + {t.inc} income + {t.no} objectives − {t.pen} penalty{t.cv ? ` − ${t.cv} convoys` : ""}{t.adj ? ` ${t.adj > 0 ? "+" : "−"} ${Math.abs(t.adj)} other` : ""}</span>
        <span>Bank after <b data-testid={`after-${e}`}>{t.after}</b></span>
      </div>
    </div>
  );
}

/**
 * Convoy disruption recorded with this turn. A victim outside this power loses the IPCs from its bank when the
 * turn is saved; if the victim is one of this power's own economies, the loss is part of its total above.
 */
function Convoys({ doc, draft, setConvoys }: { doc: GameDoc; draft: Draft; setConvoys: (fn: (c: ConvoyDraft[]) => ConvoyDraft[]) => void }) {
  const p = currentPower(doc), side = ECON[p.econ[0]].side, rows = draft.convoys ?? [];
  const victims = ECON_IDS.filter((e) => p.econ.includes(e) || sideOf(e) !== side);
  const zones = Object.keys(CONVOY_ZONES);
  const edit = (i: number, fn: (c: ConvoyDraft) => void) => setConvoys((c) => { fn(c[i]); return c; });
  return (
    <div className="econ">
      <h3><span>Convoy disruption</span><span className="note">{rows.length ? `${rows.length} recorded` : "none"}</span></h3>
      <p className="note">Record each convoy zone where IPCs were lost, and how many (work out the amount from the rulebook; ask the rules assistant on the player view if unsure).
        Enemies lose it from their bank when you save; a loss for {p.name} itself comes off its total above.</p>
      <datalist id="convoy-zones">{zones.map((z) => <option key={z} value={z}>SZ {z}: {CONVOY_ZONES[z].join(", ")}</option>)}</datalist>
      {rows.map((c, i) => {
        const touching = CONVOY_ZONES[c.zone.trim()], miss = draft.tried && !(c.zone.trim() && c.victim && c.ipc.trim() !== "");
        return (
          <div key={i} className={"cvrow" + (miss ? " miss" : "")} data-testid="convoy-row">
            <label>Sea zone<input type="text" list="convoy-zones" inputMode="numeric" maxLength={20} placeholder="e.g. 109" value={c.zone}
              onChange={(ev) => edit(i, (x) => { x.zone = ev.target.value; })} /></label>
            <label>Who loses IPCs<select value={c.victim} onChange={(ev) => edit(i, (x) => { x.victim = ev.target.value as EconId | ""; })}>
              <option value="">Choose…</option>
              {victims.map((e) => <option key={e} value={e}>{ECON[e].name}{p.econ.includes(e) ? ` (${p.name}, this turn)` : ""}</option>)}
            </select></label>
            <label>IPC lost<input type="number" inputMode="numeric" min={0} max={99} value={c.ipc} onChange={(ev) => edit(i, (x) => { x.ipc = ev.target.value; })} /></label>
            <button type="button" className="mini" aria-label="Remove this convoy row" onClick={() => setConvoys((all) => all.filter((_, j) => j !== i))}>Remove</button>
            <small className="note">
              {touching ? `Touches ${touching.join(", ")}.` : c.zone.trim() ? "Not a convoy zone in the map data: check the number." : ""}
              {touching && c.victim ? ` ${ECON[c.victim].name} holds ${convoyZoneValue(doc, c.zone.trim(), c.victim)} IPC of them.` : ""}
            </small>
          </div>
        );
      })}
      <button type="button" onClick={() => setConvoys((all) => [...all, { zone: "", victim: "", ipc: "" }])}>Add convoy disruption</button>
    </div>
  );
}

function YesNo({ value, onChange }: { value: boolean | null; onChange: (v: boolean) => void }) {
  return (
    <span className="yn">
      <button type="button" className="y" aria-pressed={value === true} onClick={() => onChange(true)}>Yes</button>
      <button type="button" className="n" aria-pressed={value === false} onClick={() => onChange(false)}>No</button>
    </span>
  );
}
