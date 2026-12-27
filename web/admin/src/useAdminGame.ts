import { useCallback, useEffect, useRef, useState } from "react";
import {
  AdminApi, applyTurn, isAuth, isConflict, liveText, normalize, publicApi, undoTurn, useGameFeed,
  type Draft, type GameDoc, type GameState, type WriteResult,
} from "@aa40/shared";

type Op = { kind: "doc" } | { kind: "turn"; id: string } | { kind: "undo"; id: string };

/**
 * Holds the admin's copy of one game and keeps it in sync with the API.
 * Changes apply locally at once, then go to the server one at a time in order. Every write carries the
 * revision it was based on; if another device changed the game first (412), queued writes are dropped and
 * the latest server copy is loaded.
 */
export function useAdminGame(api: AdminApi | null, gid: string | null, onAuthLost: () => void) {
  const [state, setStateRaw] = useState<GameState | null>(null);
  const [sync, setSync] = useState("");
  const [saving, setSaving] = useState(false);
  const ref = useRef<GameState | null>(null);
  const queue = useRef<{ op: Op; gen: number }[]>([]);
  const busy = useRef(false);
  const gen = useRef(0);
  const debounce = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const set = (s: GameState | null) => { ref.current = s; setStateRaw(s); };

  const reload = useCallback(async () => {
    if (!gid) return;
    const s = await publicApi.getGame(gid);
    if (s) set({ ...s, doc: normalize(s.doc) });
  }, [gid]);

  const send = async (op: Op): Promise<WriteResult> => {
    const s = ref.current!, a = api!;
    if (op.kind === "doc") return a.save(s.id, s.doc, s.rev);
    if (op.kind === "turn") return a.saveTurn(s.id, op.id, s.turns[op.id], s.doc, s.rev);
    return a.undo(s.id, op.id, s.doc, s.rev);
  };

  const pump = async () => {
    if (busy.current) return;
    busy.current = true;
    setSaving(true);
    try {
      while (queue.current.length) {
        const { op, gen: g } = queue.current.shift()!;
        if (g !== gen.current || !ref.current) continue;
        try {
          const r = await send(op);
          if (ref.current && ref.current.id === r.id) ref.current = { ...ref.current, rev: r.rev };
          setStateRaw(ref.current);
          setSync("Saved.");
        } catch (e) {
          if (isAuth(e)) { onAuthLost(); queue.current = []; break; }
          if (isConflict(e)) {
            gen.current++; queue.current = [];
            setSync("The game was changed on another device. Loaded the latest version: check it and redo your last change.");
            await reload();
          } else setSync("Couldn't save: " + (e as Error).message + ". Your change is only on this screen.");
        }
      }
    } finally { busy.current = false; setSaving(false); }
  };

  const enqueue = (op: Op) => {
    // Consecutive document saves collapse into one: the write sends the latest local document anyway.
    const last = queue.current[queue.current.length - 1];
    if (!(op.kind === "doc" && last?.op.kind === "doc" && last.gen === gen.current)) queue.current.push({ op, gen: gen.current });
    void pump();
  };

  /** Change the document. With delayMs, the save waits until changes stop (for sliders). */
  const mutate = (fn: (doc: GameDoc) => void, delayMs = 0) => {
    const s = ref.current;
    if (!s) return;
    const doc = structuredClone(s.doc);
    fn(doc);
    doc.updatedAt = Date.now();
    set({ ...s, doc });
    clearTimeout(debounce.current);
    if (delayMs) debounce.current = setTimeout(() => enqueue({ kind: "doc" }), delayMs);
    else enqueue({ kind: "doc" });
  };

  const saveTurn = (draft: Draft, penaltyOff: boolean) => {
    const s = ref.current;
    if (!s) return;
    const { doc, id, record } = applyTurn(s.doc, draft, penaltyOff);
    doc.updatedAt = Date.now();
    set({ ...s, doc, turns: { ...s.turns, [id]: record } });
    enqueue({ kind: "turn", id });
  };

  const undo = (id: string) => {
    const s = ref.current;
    if (!s?.turns[id]) return;
    const doc = undoTurn(s.doc, s.turns[id]);
    doc.updatedAt = Date.now();
    const turns = { ...s.turns };
    delete turns[id];
    set({ ...s, doc, turns });
    enqueue({ kind: "undo", id });
  };

  // Changes made elsewhere (a second admin device) arrive on the live feed. They never replace local changes
  // that haven't been saved yet, and an echo of this device's own save (same revision) is ignored.
  useEffect(() => { if (ref.current && ref.current.id !== gid) set(null); }, [gid]);
  const live = useGameFeed(api ? gid : null, () => (ref.current?.id === gid ? ref.current.rev : undefined), (s) => {
    if (busy.current || queue.current.length || s.id !== gid) return;
    if (ref.current?.id === s.id && s.rev <= ref.current.rev) return;
    set({ ...s, doc: normalize(s.doc) });
  });
  useEffect(() => {
    if (live.s === "connecting") return;
    setSync((m) => (m.startsWith("Couldn't") || m.startsWith("The game") ? m : liveText(live)));
  }, [live.s, live.detail]);

  /** True while writes are in flight; undo waits for them so it never races a turn that hasn't reached the server. */
  return { state, sync, setSync, saving, mutate, saveTurn, undo };
}
