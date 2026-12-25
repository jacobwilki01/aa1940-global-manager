import { useEffect, useState } from "react";
import { publicApi, type AdminApi, type RulebookPageText, type RulesStatus } from "@aa40/shared";
import { pdfPages, splitTextPages } from "./rulebookText";

/** Settings card: load the rulebook the player view's rules assistant answers from. */
export function RulebookCard({ api }: { api: AdminApi }) {
  const [status, setStatus] = useState<RulesStatus | null>(null);
  const [pages, setPages] = useState<RulebookPageText[] | null>(null);
  const [title, setTitle] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);

  const refresh = () => publicApi.rulesStatus().then(setStatus).catch((e) => setMsg("Couldn't check the rules assistant: " + e.message));
  useEffect(() => { refresh(); }, []);

  const pick = async (f: File | undefined) => {
    setPages(null); setMsg("");
    if (!f) return;
    setBusy(true);
    try {
      const isPdf = f.type === "application/pdf" || /\.pdf$/i.test(f.name);
      const p = isPdf ? await pdfPages(await f.arrayBuffer(), (n, t) => setMsg(`Reading page ${n} of ${t}…`)) : splitTextPages(await f.text());
      const chars = p.reduce((a, x) => a + x.text.length, 0);
      setPages(p);
      setTitle(f.name.replace(/\.[^.]+$/, ""));
      setMsg(p.length ? `Read ${p.length} pages, ${chars.toLocaleString()} characters. Check the count looks right, then upload.`
        : "No text found in this file. A scanned PDF has no text layer: use a text PDF, or a .txt export.");
    } catch (e) {
      setMsg("Couldn't read that file: " + (e as Error).message);
    } finally { setBusy(false); }
  };

  const upload = async () => {
    if (!pages?.length) return;
    setBusy(true);
    try {
      await api.uploadRules(title, pages);
      setPages(null); setMsg("Uploaded."); await refresh();
    } catch (e) { setMsg("Upload failed: " + (e as Error).message); } finally { setBusy(false); }
  };

  const remove = async () => {
    setBusy(true);
    try { await api.deleteRules(); setMsg("Rulebook removed."); await refresh(); }
    catch (e) { setMsg("Couldn't remove it: " + (e as Error).message); } finally { setBusy(false); }
  };

  const b = status?.book;
  return (
    <div className="card"><h3>Rules assistant</h3>
      <p className="note">Players can ask Claude about the rulebook on the player view. Answers come only from the rulebook you load here,
        with page references, and questions that aren't about the rules are turned away.</p>
      <p data-testid="rules-status">
        {!status ? "Checking…" : status.ready ? "On." : !status.configured
          ? "Off: the server has no ANTHROPIC_API_KEY (see the README)." : "Off: no rulebook loaded yet."}
        {status && ` Limits: ${status.perHour} questions per device per hour, ${status.perDay} per day in total.`}
      </p>
      {b && <p className="note">Loaded: “{b.title}”, {b.pages} pages, {b.chars.toLocaleString()} characters, {new Date(b.uploadedAt).toLocaleString()}.</p>}
      <label className="note field">Rulebook file (PDF with a text layer, or .txt)
        <input type="file" accept=".pdf,.txt,application/pdf,text/plain" disabled={busy} onChange={(e) => pick(e.target.files?.[0])} />
      </label>
      {pages && pages.length > 0 && (
        <div className="f2">
          <label>Title<input type="text" maxLength={100} value={title} onChange={(e) => setTitle(e.target.value)} /></label>
        </div>
      )}
      <p className="note" role="status">{msg}</p>
      <div className="foot" style={{ justifyContent: "flex-start" }}>
        <button type="button" className="save" disabled={busy || !pages?.length} onClick={upload}>Upload rulebook</button>
        {b && <button type="button" disabled={busy} onClick={remove}>Remove rulebook</button>}
      </div>
      <p className="note">Use your own copy of the Global 1940 Second Edition rulebook. The text is stored with your games and sent to Claude with each question.</p>
    </div>
  );
}
