"use client";
// Liaison's side panel. Chat: say what you need in plain words; Liaison splits it into requests, routes each
// one to the right department agent, and asks when it is unsure. Activity: hand-offs and agent events.
import { useCallback, useEffect, useRef, useState } from "react";
import { api, post } from "@/lib/api";
import { ago, titleCase } from "@/lib/format";
import { DEPARTMENT_LABEL } from "@/lib/roles";
import { useHeal } from "@/lib/store";
import { clamp, startDrag } from "@/lib/layout";
import { useApi } from "@/lib/useApi";
import type { AuditEntry, ChatMessage, ChatThread, Leaf } from "@/lib/types";
import { cx, Dot, Icon, Segmented, TierBadge } from "../ui";

const STATUS: Record<string, { icon: string; color: string; label: string }> = {
  done: { icon: "check_circle", color: "var(--c-green)", label: "Done" },
  suggested: { icon: "front_hand", color: "var(--c-orange)", label: "Sent for sign-off" },
  waiting: { icon: "schedule", color: "var(--c-blue)", label: "Waiting" },
  needs_input: { icon: "help", color: "var(--c-purple)", label: "Needs your answer" },
  refused: { icon: "block", color: "var(--c-red)", label: "Not allowed" },
  failed: { icon: "error", color: "var(--c-red)", label: "Failed" },
  queued: { icon: "pending", color: "var(--c-gray)", label: "Queued" },
  cancelled: { icon: "cancel", color: "var(--c-gray)", label: "Dropped" },
};

const EXAMPLES: Record<string, string[]> = {
  reception: ["New patient Ali Hassan, 54M, chest pain", "Any free beds in Ward 3A?"],
  ed_nurse: ["Suggest triage for Tan Wei Ming", "Remind the porter to take bed 3A-02"],
  ed_physician: ["New patient Ali Hassan, 54M, chest pain. Suggest triage and get a CT head", "Ceftriaxone dose for Aiman Rahman"],
  pharmacist: ["Paracetamol IV for Priya Subramaniam", "How is Tan Wei Ming?"],
  ward_nurse: ["Discharge Lim Mei Ling", "Free beds in ICU?"],
};

function threadKey(userId: number, role: string) { return `heal.liaison.${userId}.${role}`; }

function useLiaisonThread() {
  const { user, role } = useHeal();
  const [thread, setThread] = useState<ChatThread | null>(null);
  const [error, setError] = useState<string | null>(null);
  const start = useCallback(async () => {
    const t = await post<ChatThread>("/api/liaison/threads", { role });
    try { localStorage.setItem(threadKey(user.id, role), t.id); } catch {}
    setThread(t);
  }, [user.id, role]);
  useEffect(() => {
    let id: string | null = null;
    try { id = localStorage.getItem(threadKey(user.id, role)); } catch {}
    (id ? api<ChatThread>(`/api/liaison/threads/${id}`).catch(() => null) : Promise.resolve(null))
      .then((t) => (t ? setThread(t) : start()))
      .catch((e) => setError(e.message));
  }, [user.id, role, start]);
  return { thread, setThread, error, setError, start };
}

function LeafCard({ l }: { l: Leaf }) {
  const { go } = useHeal();
  const s = STATUS[l.status] ?? STATUS.done;
  const open = l.approval_id ? () => go("approvals", l.approval_id!) : l.patient_id ? () => go("patient", l.patient_id!) : undefined;
  return (
    <li className="rounded-2xl bg-canvas p-2.5">
      <div className="flex items-center gap-2">
        <span style={{ color: s.color }}><Icon name={s.icon} size={17} fill /></span>
        <span className="min-w-0 flex-1 truncate text-[12px] font-semibold">{l.label}</span>
        {l.tier && <TierBadge tier={l.tier} short />}
      </div>
      <p className="mt-1 text-[12.5px] leading-[18px] text-ink-2">{l.summary}</p>
      <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-muted">
        {l.department && <span>{DEPARTMENT_LABEL[l.department] ?? l.department}</span>}
        {l.confidence != null && <span className={cx("tnum", l.verify && "font-semibold text-t2")}>{Math.round(l.confidence * 100)}% sure{l.verify ? ", please check" : ""}</span>}
        {l.ref && <span className="font-mono text-faint">{l.ref}</span>}
        {open && (
          <button onClick={open} className="ml-auto flex items-center gap-0.5 font-semibold text-primary hover:underline">
            {l.approval_id ? "Open suggestion" : l.patient ?? "Open"} <Icon name="chevron_right" size={14} />
          </button>
        )}
      </div>
      {l.note && <p className="mt-1 text-[11px] text-faint">{l.note}</p>}
    </li>
  );
}

function Bubble({ m }: { m: ChatMessage }) {
  if (m.author === "user") {
    return (
      <div className="flex justify-end animate-rise">
        <p className="max-w-[85%] rounded-[18px] rounded-br-md bg-primary px-3.5 py-2 text-[13px] leading-[19px] text-on-primary">{m.text}</p>
      </div>
    );
  }
  const leaves = m.data.leaves ?? [];
  return (
    <div className="flex gap-2 animate-rise">
      <span className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-full bg-primary-soft text-primary"><Icon name="hub" size={16} /></span>
      <div className="min-w-0 flex-1 rounded-[18px] rounded-tl-md bg-surface px-3 py-2 shadow-card">
        {leaves.length <= 1 && <p className={cx("text-[13px] leading-[19px]", leaves.length === 1 && "sr-only")}>{m.text}</p>}
        {leaves.length > 1 && <p className="text-[12px] font-semibold text-muted">Split into {leaves.length} requests</p>}
        {leaves.length > 0 && <ul className={cx("space-y-1.5", leaves.length > 1 && "mt-1.5")}>{leaves.map((l, i) => <LeafCard key={l.ref ?? i} l={l} />)}</ul>}
        <p className="mt-1 text-[10.5px] text-faint">{ago(m.created_at)}{m.data.classifier ? ` · ${m.data.classifier}` : ""}</p>
      </div>
    </div>
  );
}

export function Chat() {
  const { role, reload } = useHeal();
  const { thread, setThread, error, setError, start } = useLiaisonThread();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { end.current?.scrollIntoView({ behavior: "smooth" }); }, [thread?.messages.length, busy]);

  async function send(msg = text) {
    if (!thread || !msg.trim() || busy) return;
    const optimistic: ChatMessage = { id: -Date.now(), author: "user", text: msg.trim(), created_at: new Date().toISOString(), data: {} };
    setThread({ ...thread, messages: [...thread.messages, optimistic] });
    setText(""); setBusy(true); setError(null);
    try {
      const r = await post<{ reply: ChatMessage; pending: ChatThread["pending"] }>(`/api/liaison/threads/${thread.id}/messages`, { text: msg.trim() });
      setThread((t) => t && { ...t, pending: r.pending, messages: [...t.messages, r.reply] });
      reload();
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }

  const empty = thread && thread.messages.length === 0;
  return (
    <>
      <div className="flex-1 space-y-3 overflow-y-auto px-3 py-4 scrollbar-thin">
        {empty && (
          <div className="px-2 pt-4 text-center">
            <span className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-primary-soft text-primary"><Icon name="forum" size={26} fill /></span>
            <p className="mt-3 text-title font-semibold">Tell Liaison what you need</p>
            <p className="mt-1 text-[12.5px] text-muted">Several things in one message are fine. Liaison opens case folders, routes each request to the right team, and asks when it isn’t sure. Clinical steps still need a human to sign.</p>
            <div className="mt-4 space-y-2">
              {(EXAMPLES[role] ?? EXAMPLES.ed_physician).map((x) => (
                <button key={x} onClick={() => send(x)} className="press block w-full rounded-2xl bg-surface px-3 py-2.5 text-left text-[12.5px] shadow-card hover:text-primary">“{x}”</button>
              ))}
            </div>
          </div>
        )}
        {thread?.messages.map((m) => <Bubble key={m.id} m={m} />)}
        {busy && (
          <div className="flex items-center gap-2 pl-9 text-[12px] text-muted">
            <span className="flex gap-1">{[0, 1, 2].map((i) => <span key={i} className="h-1.5 w-1.5 animate-shimmer rounded-full bg-muted" style={{ animationDelay: `${i * 0.2}s` }} />)}</span>
            Routing…
          </div>
        )}
        {error && <p className="rounded-xl bg-critical-bg px-3 py-2 text-[12px] text-critical">{error}</p>}
        <div ref={end} />
      </div>
      <div className="border-t border-line/70 p-3">
        {thread?.pending && <p className="mb-2 flex items-center gap-1.5 px-1 text-[11.5px] font-medium text-sys-purple"><Icon name="help" size={14} fill /> Waiting for your answer, or say “cancel”.</p>}
        <form onSubmit={(e) => { e.preventDefault(); send(); }} className="flex items-end gap-2 rounded-[20px] bg-well py-1.5 pr-1.5 pl-3.5">
          <textarea value={text} onChange={(e) => setText(e.target.value)} rows={1} disabled={!thread}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } }}
            placeholder={thread?.pending ? "Type your answer" : "Message Liaison"}
            className="max-h-32 min-h-7 flex-1 resize-none bg-transparent py-1 text-[13px] leading-5 text-ink outline-none placeholder:text-faint [field-sizing:content]" />
          <button type="submit" aria-label="Send" disabled={!text.trim() || busy}
            className="press grid h-8 w-8 shrink-0 place-items-center rounded-full bg-primary text-on-primary transition-opacity disabled:opacity-30">
            <Icon name="arrow_upward" size={19} />
          </button>
        </form>
        <div className="mt-2 flex items-center justify-between px-1 text-[10.5px] text-faint">
          <span>Liaison routes and drafts. Clinical decisions need a human.</span>
          {thread && thread.messages.length > 0 && <button onClick={start} className="font-semibold hover:text-ink">New chat</button>}
        </div>
      </div>
    </>
  );
}

export function Activity() {
  const { tasks, encounters, patient, approvals, go } = useHeal();
  const { data: audit } = useApi<AuditEntry[]>(`/api/audit?limit=30&t=${approvals.length}-${tasks.length}`);
  const title = (id: number) => tasks.find((t) => t.id === id)?.title ?? `Task ${id}`;
  const handoffs = tasks.filter((t) => t.status !== "done" && (t.depends_on.length > 0 || t.assigned_agent === "liaison"));
  const agentEvents = (audit ?? []).filter((e) => e.actor_type === "agent" && e.action.startsWith("tool.")).slice(0, 8);
  return (
    <div className="flex-1 space-y-6 overflow-y-auto p-4 scrollbar-thin">
      <section>
        <h3 className="mb-2 flex items-center justify-between text-[11px] font-semibold uppercase tracking-[0.06em] text-faint">
          Hand-offs in flight <span className="tnum">{handoffs.length}</span>
        </h3>
        {handoffs.length === 0 && <p className="text-muted">Nothing waiting between departments.</p>}
        <ul className="space-y-2">
          {handoffs.map((t) => {
            const enc = encounters.find((e) => e.id === t.encounter_id);
            const p = patient(enc?.patient_id);
            const waiting = t.depends_on.map(title);
            return (
              <li key={t.id}>
                <button onClick={() => (p ? go("patient", p.id) : go("tasks"))} className="press w-full rounded-2xl bg-surface p-3 text-left shadow-card">
                  <div className="flex items-center justify-between gap-2 text-[11px] text-muted">
                    <span>{DEPARTMENT_LABEL[t.department] ?? t.department}{p ? ` · ${p.full_name}` : ""}</span>
                    <TierBadge tier={t.tier} short />
                  </div>
                  <p className="mt-1 font-medium">{t.title}</p>
                  {waiting.length > 0 && (
                    <p className="mt-1.5 flex items-start gap-1.5 text-[12px] text-muted">
                      <Icon name="link" size={14} className="mt-px text-faint" /><span>Waiting on {waiting.join(", ").toLowerCase()}</span>
                    </p>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      </section>
      <section>
        <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-[0.06em] text-faint">Agent activity</h3>
        <ol className="relative space-y-3 border-l border-line pl-4">
          {agentEvents.length === 0 && <li className="text-muted">No agent activity yet.</li>}
          {agentEvents.map((e) => (
            <li key={e.id} className="relative">
              <span className={cx("absolute top-1.5 -left-[19.5px] h-2 w-2 rounded-full ring-2 ring-canvas", e.tier === "T2" ? "bg-t2-edge" : "bg-t1")} />
              <p className="text-[12.5px]"><span className="font-medium">{titleCase(e.actor)}</span> ran {e.action.replace("tool.", "")}</p>
              <p className="text-[11px] text-faint tnum">{ago(e.ts)}{e.tier === "T2" ? " · sent for approval" : ""}</p>
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}

export function LiaisonDrawer({ side = "right" }: { side?: "left" | "right" }) {
  const { layout, setLayout, toggleLiaison } = useHeal();
  const [tab, setTab] = useState<"chat" | "activity">("chat");
  const width = layout.liaisonWidth;
  return (
    <aside style={{ width }} className={cx("relative hidden shrink-0 flex-col border-line/70 bg-canvas lg:flex", side === "right" ? "border-l" : "border-r")}>
      <div role="separator" aria-orientation="vertical" aria-label="Resize Liaison"
        onPointerDown={(e) => startDrag(e, "x", width, side === "right", (w) => setLayout({ liaisonWidth: clamp(w, 300, 640) }))}
        className={cx("absolute inset-y-0 z-10 w-1.5 cursor-col-resize hover:bg-primary/30", side === "right" ? "-left-[3px]" : "-right-[3px]")} />
      <div className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-line/70 px-3">
        <div className="flex items-center gap-2.5">
          <span className="grid h-8 w-8 place-items-center rounded-[9px] text-white" style={{ background: "linear-gradient(150deg, var(--c-mint), var(--c-primary))" }}><Icon name="hub" size={18} fill /></span>
          <div className="leading-tight">
            <p className="font-semibold">Liaison</p>
            <p className="flex items-center gap-1 text-[11px] text-muted"><Dot className="bg-sys-green" /> Routing across departments</p>
          </div>
        </div>
        <div className="flex items-center gap-1">
          <Segmented value={tab} onChange={setTab} options={[{ id: "chat", label: "Chat" }, { id: "activity", label: "Activity" }]} />
          <button aria-label="Close Liaison" onClick={toggleLiaison} className="grid h-8 w-8 place-items-center rounded-full text-muted hover:bg-well hover:text-ink">
            <Icon name={side === "right" ? "right_panel_close" : "left_panel_close"} size={18} />
          </button>
        </div>
      </div>
      {tab === "chat" ? <Chat /> : <Activity />}
    </aside>
  );
}
