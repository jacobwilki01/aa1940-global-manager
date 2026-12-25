import { useEffect, useRef, useState } from "react";
import { ApiError, publicApi, type RulesAnswer, type RulesStatus } from "@aa40/shared";

interface Asked { q: string; a?: RulesAnswer; err?: string }

/** Ask Claude about the rulebook. The server turns away anything that isn't a rules question. */
export function RulesAssistant({ question, setQuestion }: { question: string; setQuestion: (q: string) => void }) {
  const [status, setStatus] = useState<RulesStatus | null>(null);
  const [statusErr, setStatusErr] = useState("");
  const [log, setLog] = useState<Asked[]>([]);
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);

  useEffect(() => { publicApi.rulesStatus().then(setStatus).catch((e) => setStatusErr(e.message)); }, []);
  useEffect(() => { if (question) box.current?.focus(); }, [question]);

  const max = status?.maxQuestion ?? 500;
  const ask = async () => {
    const q = question.trim();
    if (q.length < 3 || busy) return;
    setBusy(true);
    try {
      const a = await publicApi.askRules(q);
      setLog((l) => [{ q, a }, ...l]);
      setQuestion("");
    } catch (e) {
      setLog((l) => [{ q, err: e instanceof ApiError ? e.message : "Couldn't reach the server." }, ...l]);
    } finally { setBusy(false); }
  };

  if (statusErr) return <p className="note">Can't reach the rules assistant: {statusErr}</p>;
  if (status && !status.ready)
    return <p className="note" data-testid="rules-off">The rules assistant is off{!status.configured ? "" : ": no rulebook has been loaded yet"}. The admin can turn it on.</p>;

  return (
    <div>
      <form onSubmit={(e) => { e.preventDefault(); ask(); }}>
        <label className="note field" htmlFor="rq">Ask about the {status?.book?.title ?? "rulebook"}</label>
        <textarea id="rq" ref={box} rows={3} maxLength={max} value={question} placeholder="e.g. Can a submarine retreat after the first round of combat?"
          onChange={(e) => setQuestion(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) ask(); }} />
        <div className="foot" style={{ justifyContent: "space-between" }}>
          <small className="note">{question.length}/{max}</small>
          <button type="submit" className="save" disabled={busy || question.trim().length < 3}>{busy ? "Looking it up…" : "Ask"}</button>
        </div>
      </form>
      <p className="note">Answers come from the rulebook only, with page references: check the page for anything that decides a battle.
        Strategy and anything other than the rules are turned away.</p>
      <div className="answers" aria-live="polite">
        {log.map((x, i) => <AnswerCard key={log.length - i} asked={x} />)}
      </div>
    </div>
  );
}

function AnswerCard({ asked }: { asked: Asked }) {
  const { q, a, err } = asked;
  const sources: { page: number; quote: string }[] = [];
  for (const s of a?.segments ?? []) for (const c of s.citations) if (!sources.some((x) => x.page === c.page && x.quote === c.quote)) sources.push(c);
  return (
    <div className={"answer" + (a && !a.answered ? " turned" : "") + (err ? " err" : "")} data-testid="answer">
      <div className="q">{q}</div>
      {err && <p className="warn">{err}</p>}
      {a && (
        <p className="a">
          {a.segments.map((s, i) => (
            <span key={i}>{s.text}{[...new Set(s.citations.map((c) => c.page))].map((p) => <sup key={p} className="cite">p. {p}</sup>)}</span>
          ))}
        </p>
      )}
      {sources.length > 0 && (
        <details>
          <summary>Rulebook passages ({sources.length})</summary>
          <ul className="srcs">{sources.map((c, i) => <li key={i}><b>Page {c.page}:</b> “{c.quote.trim()}”</li>)}</ul>
        </details>
      )}
    </div>
  );
}
