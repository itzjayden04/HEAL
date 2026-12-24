"use client";
// The Chat side panel (called Liaison in the code and API). Chat: say what you need in plain words; it splits it
// into requests, routes each one to the right department agent, and asks when it is unsure. Activity: what you
// asked it to do, live (the full page is the "requests" view, components/views/requests.tsx).
import { useCallback, useEffect, useRef, useState } from "react";
import { api, post } from "@/lib/api";
import { ago, titleCase } from "@/lib/format";
import { DEPARTMENT_LABEL } from "@/lib/roles";
import { useHeal } from "@/lib/store";
import { clamp, golden, type Slot, snapGolden, startDrag } from "@/lib/layout";
import { useApi } from "@/lib/useApi";
import { Mascot } from "../buddy";
import type { AuditEntry, ChatMessage, ChatThread, KnowledgeSource, Leaf, LiaisonActivityItem } from "@/lib/types";
import { cx, Dot, Icon, SearchInput, Segmented } from "../ui";
import { cardOf, cardVerdict, LeafCardBlock, type Verdict } from "./cards";
import { Frame, type FrameAnswer } from "./frames";

const STATUS: Record<string, { icon: string; color: string; label: string }> = {
  done: { icon: "check_circle", color: "var(--c-green)", label: "Done" },
  suggested: { icon: "front_hand", color: "var(--c-orange)", label: "Sent for sign-off" },
  waiting: { icon: "schedule", color: "var(--c-blue)", label: "Waiting" },
  needs_input: { icon: "help", color: "var(--c-purple)", label: "Needs your answer" },
  refused: { icon: "block", color: "var(--c-red)", label: "Not allowed" },
  failed: { icon: "error", color: "var(--c-red)", label: "Failed" },
  queued: { icon: "pending", color: "var(--c-gray)", label: "Queued" },
  cancelled: { icon: "cancel", color: "var(--c-gray)", label: "Dropped" },
  advised: { icon: "psychology", color: "var(--c-purple)", label: "Plan for the clinician" },
};

const EXAMPLES: Record<string, string[]> = {
  reception: ["New patient Ali Hassan, 54M, chest pain", "Any free beds in Ward 3A?"],
  ed_nurse: ["Suggest triage for Tan Wei Ming", "Remind the porter to take bed 3A-02"],
  ed_physician: ["New patient Ali Hassan, 54M, chest pain. Suggest triage and get a CT head", "Ceftriaxone dose for Aiman Rahman"],
  pharmacist: ["Paracetamol IV for Priya Subramaniam", "How is Tan Wei Ming?"],
  ward_nurse: ["Discharge Lim Mei Ling", "Free beds in ICU?"],
};

// ---------------------------------------------------------------- files and voice
/** The knowledge base sections Chat read before answering, so staff can see where an answer came from. */
function Sources({ list }: { list: KnowledgeSource[] }) {
  const { go } = useHeal();
  return (
    <div className="mt-2 border-t border-line pt-1.5">
      <p className="flex items-center gap-1 text-caption font-semibold uppercase tracking-[0.04em] text-faint"><Icon name="local_library" size={13} /> From the knowledge base</p>
      <ul className="mt-1 flex flex-wrap gap-1">
        {list.map((s) => (
          <li key={s.id}>
            <button onClick={() => go("knowledge")} title={s.sources} className="max-w-[220px] truncate rounded-full bg-well px-2 py-0.5 text-caption text-muted hover:text-ink">{s.title}: {s.heading}</button>
          </li>
        ))}
      </ul>
    </div>
  );
}

// Files are read to text on the server (PDF text layer, OCR for images and scans); only that text goes to Liaison.
type Kind = "pdf" | "image" | "text";
type Att = { key: string; name: string; kind: Kind; status: "reading" | "ready" | "error"; text?: string; chars?: number; note?: string | null; error?: string };
type Msg = ChatMessage & { data: ChatMessage["data"] & { answer?: string; read?: string[]; attachments?: { name: string; kind: Kind }[] } };
const MAX_FILES = 3;
const MAX_MB = 10;
const ACCEPT = "application/pdf,image/png,image/jpeg,image/webp,image/gif,image/bmp,image/tiff,.txt,.csv,.md";
const KIND_ICON: Record<Kind, string> = { pdf: "picture_as_pdf", image: "image", text: "description" };
const kindOf = (f: File): Kind | null =>
  f.type === "application/pdf" || /\.pdf$/i.test(f.name) ? "pdf"
    : f.type.startsWith("image/") ? "image"
    : f.type.startsWith("text/") || /\.(txt|csv|md)$/i.test(f.name) ? "text" : null;
const dataUrl = (f: File) => new Promise<string>((ok, bad) => {
  const r = new FileReader();
  r.onload = () => ok(String(r.result)); r.onerror = () => bad(new Error("Couldn't open that file"));
  r.readAsDataURL(f);
});

/* eslint-disable @typescript-eslint/no-explicit-any */
type Recognizer = { lang: string; continuous: boolean; interimResults: boolean; start(): void; stop(): void;
  onresult: ((e: any) => void) | null; onend: (() => void) | null; onerror: ((e: any) => void) | null };
function speechCtor(): (new () => Recognizer) | null {
  if (typeof window === "undefined") return null;
  const w = window as any;
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}
/* eslint-enable @typescript-eslint/no-explicit-any */

// Browser speech-to-text. Words land in the message box so they can be checked before sending.
function useDictation(setText: (fn: (t: string) => string) => void) {
  const [listening, setListening] = useState(false);
  const [supported, setSupported] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const rec = useRef<Recognizer | null>(null);
  useEffect(() => { setSupported(!!speechCtor()); return () => rec.current?.stop(); }, []);
  const toggle = useCallback(() => {
    if (rec.current) { rec.current.stop(); return; }
    const Ctor = speechCtor();
    if (!Ctor) return;
    const r = new Ctor();
    r.lang = navigator.language || "en-US";
    r.continuous = true; r.interimResults = true;
    let base = "";
    setText((t) => { base = t && !/\s$/.test(t) ? `${t} ` : t; return t; });
    let finals = "";
    r.onresult = (e) => {
      let interim = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const said = e.results[i][0].transcript;
        if (e.results[i].isFinal) finals += said; else interim += said;
      }
      setText(() => (base + finals + interim).replace(/\s+/g, " ").trimStart());
    };
    r.onerror = (e) => setError(e.error === "not-allowed" || e.error === "service-not-allowed"
      ? "Microphone access is blocked. Allow it in the browser's address bar." : e.error === "no-speech" ? null : "Voice input stopped.");
    r.onend = () => { rec.current = null; setListening(false); };
    rec.current = r; setError(null); setListening(true);
    try { r.start(); } catch { rec.current = null; setListening(false); }
  }, [setText]);
  const stop = useCallback(() => rec.current?.stop(), []);
  return { listening, supported, error, toggle, stop };
}

function FileChip({ a, onRemove }: { a: Att; onRemove?: () => void }) {
  const detail = a.status === "reading" ? "Reading…" : a.status === "error" ? a.error
    : a.chars ? `${a.chars.toLocaleString()} characters${a.note ? ` · ${a.note}` : ""}` : a.note ?? "No text found";
  return (
    <li title={a.note ?? a.error ?? undefined} className={cx("flex max-w-full items-center gap-2 rounded-xl bg-surface py-1.5 pr-1.5 pl-2 shadow-card animate-rise",
      a.status === "error" && "ring-1 ring-critical/40")}>
      <span className={a.status === "error" ? "text-critical" : "text-primary"}>
        {a.status === "reading" ? <span className="block h-[18px] w-[18px] animate-spin rounded-full border-2 border-primary/25 border-t-primary" /> : <Icon name={KIND_ICON[a.kind]} size={18} />}
      </span>
      <span className="min-w-0 leading-tight">
        <span className="block truncate text-caption font-medium">{a.name}</span>
        <span className={cx("block truncate text-caption", a.status === "error" ? "text-critical" : "text-faint")}>{detail}</span>
      </span>
      {onRemove && (
        <button type="button" aria-label={`Remove ${a.name}`} onClick={onRemove} className="grid h-6 w-6 shrink-0 place-items-center rounded-full text-faint hover:bg-well hover:text-ink">
          <Icon name="close" size={15} />
        </button>
      )}
    </li>
  );
}

/** This person's own conversation, kept on the server: the same chat on any computer they sign in from. */
function useLiaisonThread() {
  const { user, role } = useHeal();
  const [thread, setThread] = useState<ChatThread | null>(null);
  const [error, setError] = useState<string | null>(null);
  const start = useCallback(async () => {
    setThread(await post<ChatThread>("/api/liaison/threads", { role }));
  }, [role]);
  useEffect(() => {
    setThread(null);
    api<ChatThread>("/api/liaison/threads/mine").then(setThread).catch((e) => setError(e.message));
  }, [user.id, role]);
  return { thread, setThread, error, setError, start };
}

type Answer = (a: FrameAnswer) => void;
/** Frames take answers only in the newest Chat reply, and only while that reply is still waiting on one. */
type FrameCtx = { live: boolean; busy: boolean; onAnswer: Answer };

/** The green tick says the agent finished its job, which is not the same as "this medicine is safe". Where the
 *  reply carries a precision card, the card's verdict drives the mark, so a blocked medicine is never ticked
 *  green, and a medicine whose gene was never tested is grey, never green. */
const CARD_MARK: Record<Verdict, { icon: string; color: string; label: string }> = {
  blocked: { icon: "block", color: "var(--c-red)", label: "Unsafe medicine blocked" },
  caution: { icon: "warning", color: "var(--c-orange)", label: "Use with care" },
  unchecked: { icon: "help", color: "var(--c-gray)", label: "Not checked yet" },
  clear: { icon: "check_circle", color: "var(--c-green)", label: "Checked, no problem found" },
};

function LeafCard({ l, ctx }: { l: Leaf; ctx: FrameCtx }) {
  const { go } = useHeal();
  const card = cardOf(l);
  const s = card ? CARD_MARK[cardVerdict(card)] : STATUS[l.status] ?? STATUS.done;
  const open = l.approval_id ? () => go("approvals", l.approval_id!) : l.patient_id ? () => go("patient", l.patient_id!) : undefined;
  return (
    <li className="rounded-2xl bg-canvas p-2.5">
      <div className="flex items-start gap-2">
        <span className="mt-px" style={{ color: s.color }}><Icon name={s.icon} size={17} fill /></span>
        <span className="min-w-0 flex-1 text-caption font-semibold">{l.label}</span>
      </div>
      {/* With a card, the card is the answer: the prose summary would only repeat it in a weaker form. */}
      {card ? <LeafCardBlock card={card} /> : <p className="mt-1 whitespace-pre-line text-body text-ink-2">{l.summary}</p>}
      <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-caption text-muted">
        {l.department && <span>{DEPARTMENT_LABEL[l.department] ?? l.department}</span>}
        {l.verify && <span className="font-semibold text-t2">Please check this</span>}
        {open && (
          <button onClick={open} className="ml-auto flex items-center gap-0.5 font-semibold text-primary hover:underline">
            {l.approval_id ? "Open suggestion" : l.patient ?? "Open"} <Icon name="chevron_right" size={14} />
          </button>
        )}
      </div>
      {l.note && <p className="mt-1 text-caption text-muted">{l.note}</p>}
      {l.frame && <Frame frame={l.frame} active={ctx.live && l.status === "needs_input"} busy={ctx.busy} onAnswer={ctx.onAnswer} />}
    </li>
  );
}

function Bubble({ m, ctx }: { m: Msg; ctx: FrameCtx }) {
  if (m.author === "user") {
    const files = m.data.attachments ?? [];
    return (
      <div className="flex flex-col items-end gap-1 animate-rise">
        {files.length > 0 && (
          <ul className="flex max-w-[85%] flex-wrap justify-end gap-1">
            {files.map((f, i) => (
              <li key={i} className="flex max-w-full items-center gap-1.5 rounded-full bg-primary-soft px-2.5 py-1 text-caption font-medium text-primary">
                <Icon name={KIND_ICON[f.kind] ?? "draft"} size={14} /><span className="truncate">{f.name}</span>
              </li>
            ))}
          </ul>
        )}
        {m.text && <p className="max-w-[85%] whitespace-pre-wrap rounded-[18px] rounded-br-md bg-primary px-3.5 py-2 text-body text-on-primary">{m.text}</p>}
      </div>
    );
  }
  const leaves = m.data.leaves ?? [];
  if (m.data.answer) {
    return (
      <div className="flex gap-2 animate-rise">
        <Mascot size={28} still className="mt-0.5" />
        <div className="min-w-0 flex-1 rounded-[18px] rounded-tl-md bg-surface px-3 py-2 shadow-card">
          {m.data.read && m.data.read.length > 0 && (
            <p className="mb-1 flex items-center gap-1 truncate text-caption font-medium text-muted"><Icon name="plagiarism" size={14} /> Read {m.data.read.join(", ")}</p>
          )}
          <p className="whitespace-pre-line text-body">{m.data.answer}</p>
          {leaves.length > 0 && <ul className="mt-2 space-y-1.5">{leaves.map((l, i) => <LeafCard key={l.ref ?? i} l={l} ctx={ctx} />)}</ul>}
          {m.data.sources && m.data.sources.length > 0 && <Sources list={m.data.sources} />}
          <p className="mt-1 text-caption text-muted">{ago(m.created_at)}{m.data.read?.length ? " · from the file text, please check against the original" : ""}</p>
        </div>
      </div>
    );
  }
  return (
    <div className="flex gap-2 animate-rise">
      <Mascot size={28} still className="mt-0.5" />
      <div className="min-w-0 flex-1 rounded-[18px] rounded-tl-md bg-surface px-3 py-2 shadow-card">
        {leaves.length <= 1 && <p className={cx("text-body", leaves.length === 1 && "sr-only")}>{m.text}</p>}
        {leaves.length > 1 && <p className="text-caption font-semibold text-muted">Split into {leaves.length} requests</p>}
        {leaves.length > 0 && <ul className={cx("space-y-1.5", leaves.length > 1 && "mt-1.5")}>{leaves.map((l, i) => <LeafCard key={l.ref ?? i} l={l} ctx={ctx} />)}</ul>}
        {m.data.frame && <Frame frame={m.data.frame} active={ctx.live} busy={ctx.busy} onAnswer={ctx.onAnswer} />}
        <p className="mt-1 text-caption text-muted">{ago(m.created_at)}</p>
      </div>
    </div>
  );
}

// Other screens (the Activity page) can hand Chat a message to check and send. It lands in the box, never sent unseen.
let draftWaiting: string | null = null;
export function draftInChat(text: string) {
  draftWaiting = text;
  window.dispatchEvent(new CustomEvent("heal:chat-draft"));
}

// A question asked from outside the chat (the header's "Ask HEAL"). Held until the chat is open and ready, then sent.
let queued: string | null = null;
export function askLiaison(text: string) {
  queued = text;
  window.dispatchEvent(new Event("heal:ask"));
}

export function Chat() {
  const { role, reload } = useHeal();
  const [asked, setAsked] = useState(0);
  useEffect(() => { const f = () => setAsked((n) => n + 1); window.addEventListener("heal:ask", f); return () => window.removeEventListener("heal:ask", f); }, []);
  const { thread, setThread, error, setError, start } = useLiaisonThread();
  const [text, setText] = useState("");
  useEffect(() => {
    const take = () => { if (draftWaiting) { const t = draftWaiting; draftWaiting = null; setText(t); } };
    take();
    window.addEventListener("heal:chat-draft", take);
    return () => window.removeEventListener("heal:chat-draft", take);
  }, []);
  const [busy, setBusy] = useState(false);
  const [files, setFiles] = useState<Att[]>([]);
  const [dragging, setDragging] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const voice = useDictation(setText);
  // A hard request goes to the stronger model, which can take a while: say so instead of looking stuck.
  const [slow, setSlow] = useState(false);
  useEffect(() => { if (!busy) { setSlow(false); return; } const t = setTimeout(() => setSlow(true), 4000); return () => clearTimeout(t); }, [busy]);
  // Scroll only the chat, never the page around it (scrollIntoView would move every scrolling ancestor).
  useEffect(() => { const el = scroller.current; if (el) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" }); }, [thread?.messages.length, busy]);

  const reading = files.some((f) => f.status === "reading");
  const ready = files.filter((f) => f.status === "ready");

  async function addFiles(list: FileList | File[]) {
    const room = MAX_FILES - files.length;
    const picked = Array.from(list).slice(0, Math.max(room, 0));
    if (list.length > picked.length) setError(`Up to ${MAX_FILES} files per message.`);
    for (const f of picked) {
      const key = `${f.name}-${f.size}-${Math.random().toString(36).slice(2, 7)}`;
      const kind = kindOf(f);
      const base: Att = { key, name: f.name || "pasted image", kind: kind ?? "text", status: "reading" };
      const fail = (msg: string) => setFiles((fs) => fs.map((x) => (x.key === key ? { ...x, status: "error", error: msg } : x)));
      setFiles((fs) => [...fs, base]);
      if (!kind) { fail("Only PDFs, images and text files"); continue; }
      if (f.size > MAX_MB * 1024 * 1024) { fail(`Over ${MAX_MB} MB`); continue; }
      dataUrl(f)
        .then((data) => post<{ text: string; chars: number; note: string | null }>("/api/liaison/extract", { name: base.name, mime: f.type || null, data }))
        .then((r) => setFiles((fs) => fs.map((x) => (x.key === key ? { ...x, status: "ready", text: r.text, chars: r.chars, note: r.note } : x))))
        .catch((e: Error) => fail(e.message));
    }
  }

  async function send(msg = text, answer?: FrameAnswer["answer"]) {
    if (!thread || busy || reading || (!msg.trim() && ready.length === 0 && !answer)) return;
    voice.stop();
    const attachments = answer ? [] : ready.map((f) => ({ name: f.name, kind: f.kind, text: f.text ?? "" }));
    const optimistic: Msg = { id: -Date.now(), author: "user", text: msg.trim(), created_at: new Date().toISOString(),
      data: { attachments: attachments.map(({ name, kind }) => ({ name, kind })) } };
    const keptText = text, keptFiles = files; // put back if the send fails: nothing typed is lost
    setThread({ ...thread, messages: [...thread.messages, optimistic] });
    if (!answer) { setText(""); setFiles([]); }
    setBusy(true); setError(null);
    try {
      const r = await post<{ reply: ChatMessage; pending: ChatThread["pending"] }>(`/api/liaison/threads/${thread.id}/messages`, { text: msg.trim(), attachments, answer });
      setThread((t) => t && { ...t, pending: r.pending, messages: [...t.messages, r.reply] });
      reload();
    } catch (e) {
      setError((e as Error).message);
      // the message never reached HEAL, so it must not sit in the chat as if it had
      setThread((t) => t && { ...t, messages: t.messages.filter((x) => x.id !== optimistic.id) });
      if (!answer) { setText(keptText); setFiles(keptFiles); }
    } finally { setBusy(false); }
  }

  // A question asked from elsewhere waits for the chat to be ready and free, then goes. `busy` is in the inputs,
  // so one asked mid-answer is sent as soon as that answer lands instead of sitting there forever.
  useEffect(() => {
    if (!thread || busy || !queued) return;
    const q = queued;
    queued = null;
    send(q);
  }, [thread?.id, asked, busy]); // eslint-disable-line react-hooks/exhaustive-deps

  const empty = thread && thread.messages.length === 0;
  const canSend = !!thread && !busy && !reading && (!!text.trim() || ready.length > 0);
  const tool = "grid h-8 w-8 shrink-0 place-items-center rounded-full text-muted transition-colors hover:bg-surface hover:text-ink disabled:opacity-30";
  return (
    <div className="relative flex min-h-0 flex-1 flex-col"
      onDragOver={(e) => { if (e.dataTransfer.types.includes("Files")) { e.preventDefault(); setDragging(true); } }}
      onDragLeave={(e) => { if (e.currentTarget === e.target) setDragging(false); }}
      onDrop={(e) => { if (e.dataTransfer.files.length) { e.preventDefault(); addFiles(e.dataTransfer.files); } setDragging(false); }}>
      {dragging && (
        <div className="pointer-events-none absolute inset-2 z-20 grid place-items-center rounded-3xl border-2 border-dashed border-primary/50 bg-canvas/85 backdrop-blur-sm">
          <p className="flex items-center gap-2 text-body font-semibold text-primary"><Icon name="upload_file" size={20} /> Drop a PDF or image</p>
        </div>
      )}
      <div ref={scroller} className="flex-1 space-y-3 overflow-y-auto px-3 py-4 scrollbar-thin">
        {empty && (
          <div className="px-2 pt-4 text-center">
            <Mascot size={64} ring className="mx-auto" />
            <p className="mt-3 text-title font-semibold">What do you need?</p>
            <p className="mt-1 text-body text-muted">Several things in one message are fine. Chat opens case folders, routes each request to the right team, and asks when it isn’t sure. Attach a PDF or photo of a letter, or speak instead of typing. Clinical steps still need a human to sign.</p>
            <div className="mt-4 space-y-2">
              {(EXAMPLES[role] ?? EXAMPLES.ed_physician).map((x) => (
                <button key={x} onClick={() => send(x)} className="fx-soft block w-full rounded-2xl bg-surface px-3 py-2.5 text-left text-body shadow-card hover:text-primary">“{x}”</button>
              ))}
            </div>
          </div>
        )}
        {thread?.messages.map((m, i) => {
          const last = i === thread.messages.length - 1;
          const live = last && m.author === "liaison" && !!thread.pending;
          return <Bubble key={m.id} m={m as Msg} ctx={{ live, busy, onAnswer: (a) => send(a.text, a.answer) }} />;
        })}
        {busy && (
          <div className="flex items-center gap-2 pl-9 text-caption text-muted">
            <span className="flex gap-1">{[0, 1, 2].map((i) => <span key={i} className="h-1.5 w-1.5 animate-shimmer rounded-full bg-muted" style={{ animationDelay: `${i * 0.2}s` }} />)}</span>
            {(thread?.messages.at(-1) as Msg | undefined)?.data.attachments?.length ? "Reading…" : slow ? "Thinking it through…" : "Routing…"}
          </div>
        )}
        {error && <p className="rounded-xl bg-critical-bg px-3 py-2 text-caption text-critical">{error}</p>}
      </div>
      <div className="border-t border-line/70 p-3">
        {thread?.pending && <p className="mb-2 flex items-center gap-1.5 px-1 text-caption font-medium text-sys-purple"><Icon name="help" size={14} fill /> Answer above, or type it. Say “cancel” to drop it.</p>}
        {files.length > 0 && (
          <ul className="mb-2 flex flex-wrap gap-1.5">
            {files.map((a) => <FileChip key={a.key} a={a} onRemove={() => setFiles((fs) => fs.filter((x) => x.key !== a.key))} />)}
          </ul>
        )}
        {(voice.listening || voice.error) && (
          <p className={cx("mb-2 flex items-center gap-1.5 px-1 text-caption font-medium", voice.error ? "text-critical" : "text-sys-red")}>
            {voice.error ? <><Icon name="mic_off" size={14} /> {voice.error}</>
              : <><span className="h-2 w-2 animate-pulse rounded-full bg-sys-red" /> Listening. Tap the mic again to stop.</>}
          </p>
        )}
        <form onSubmit={(e) => { e.preventDefault(); send(); }} className="focus-ring-inset flex items-end gap-1 rounded-[20px] bg-well py-1.5 pr-1.5 pl-1.5">
          <input ref={picker} type="file" accept={ACCEPT} multiple hidden
            onChange={(e) => { if (e.target.files) addFiles(e.target.files); e.target.value = ""; }} />
          <button type="button" aria-label="Attach a PDF or image" title="Attach a PDF or image (text is read, not the picture)"
            disabled={!thread || files.length >= MAX_FILES} onClick={() => picker.current?.click()} className={tool}>
            <Icon name="attach_file" size={19} />
          </button>
          <textarea value={text} onChange={(e) => setText(e.target.value)} rows={1} disabled={!thread}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } }}
            onPaste={(e) => { const fs = Array.from(e.clipboardData.files); if (fs.length) { e.preventDefault(); addFiles(fs); } }}
            placeholder={voice.listening ? "Listening…" : thread?.pending ? "Type your answer" : files.length ? "Ask about the file, or just send" : "Message Chat"}
            className="max-h-32 min-h-7 flex-1 resize-none bg-transparent px-1 py-1 text-body leading-5 text-ink outline-none placeholder:text-faint [field-sizing:content]" />
          {voice.supported && (
            <button type="button" aria-label={voice.listening ? "Stop voice input" : "Speak instead of typing"} aria-pressed={voice.listening}
              title={voice.listening ? "Stop" : "Speak instead of typing"} disabled={!thread} onClick={voice.toggle}
              className={cx(tool, voice.listening && "bg-sys-red/15 text-sys-red hover:bg-sys-red/20 hover:text-sys-red")}>
              <Icon name="mic" size={19} fill={voice.listening} />
            </button>
          )}
          <button type="submit" aria-label="Send" disabled={!canSend}
            className="fx-primary grid h-8 w-8 shrink-0 place-items-center rounded-full bg-primary text-on-primary disabled:opacity-30">
            <Icon name="arrow_upward" size={19} />
          </button>
        </form>
        <div className="mt-2 flex items-center justify-between px-1 text-caption text-faint">
          <span>Chat routes and drafts. Clinical decisions need a human.</span>
          {thread && thread.messages.length > 0 && <button onClick={start} className="font-semibold hover:text-ink">New chat</button>}
        </div>
      </div>
    </div>
  );
}

export function Activity() {
  const { tasks, encounters, patient, approvals, go } = useHeal();
  const { data: audit } = useApi<AuditEntry[]>(`/api/activity?limit=30&t=${approvals.length}-${tasks.length}`);
  const title = (id: number) => tasks.find((t) => t.id === id)?.title ?? `Task ${id}`;
  const handoffs = tasks.filter((t) => t.status !== "done" && (t.depends_on.length > 0 || t.assigned_agent === "liaison"));
  const agentEvents = (audit ?? []).filter((e) => e.actor_type === "agent" && e.action.startsWith("tool.")).slice(0, 8);
  return (
    <div className="flex-1 space-y-6 overflow-y-auto p-4 scrollbar-thin">
      <section>
        <h3 className="mb-2 flex items-center justify-between text-caption font-semibold uppercase tracking-[0.06em] text-faint">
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
                <button onClick={() => (p ? go("patient", p.id) : go("tasks"))} className="fx-soft w-full rounded-2xl bg-surface p-3 text-left shadow-card">
                  <div className="flex items-center justify-between gap-2 text-caption text-muted">
                    <span>{DEPARTMENT_LABEL[t.department] ?? t.department}{p ? ` · ${p.full_name}` : ""}</span>
                  </div>
                  <p className="mt-1 font-medium">{t.title}</p>
                  {waiting.length > 0 && (
                    <p className="mt-1.5 flex items-start gap-1.5 text-caption text-muted">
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
        <h3 className="mb-2 text-caption font-semibold uppercase tracking-[0.06em] text-faint">Agent activity</h3>
        <ol className="relative space-y-3 border-l border-line pl-4">
          {agentEvents.length === 0 && <li className="text-muted">No agent activity yet.</li>}
          {agentEvents.map((e) => (
            <li key={e.id} className="relative">
              <span className={cx("absolute top-1.5 -left-[19.5px] h-2 w-2 rounded-full ring-2 ring-canvas", e.tier === "T2" ? "bg-t2-edge" : "bg-t1")} />
              <p className="text-body"><span className="font-medium">{titleCase(e.actor)}</span> ran {e.action.replace("tool.", "")}</p>
              <p className="text-caption text-faint tnum">{ago(e.ts)}{e.tier === "T2" ? " · sent for approval" : ""}</p>
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}

const LIVE: Record<string, { label: string; color: string; icon: string }> = {
  pending: { label: "Waiting for sign-off", color: "var(--c-orange)", icon: "front_hand" },
  approved: { label: "Signed", color: "var(--c-green)", icon: "verified" },
  verified: { label: "Verified", color: "var(--c-green)", icon: "verified" },
  rejected: { label: "Declined", color: "var(--c-red)", icon: "block" },
  open: { label: "To do", color: "var(--c-blue)", icon: "radio_button_unchecked" },
  todo: { label: "To do", color: "var(--c-blue)", icon: "radio_button_unchecked" },
  in_progress: { label: "In progress", color: "var(--c-blue)", icon: "pending" },
  blocked: { label: "Waiting on other work", color: "var(--c-gray)", icon: "link" },
  draft: { label: "Draft, needs signing", color: "var(--c-orange)", icon: "edit_note" },
  signed: { label: "Signed", color: "var(--c-green)", icon: "verified" },
  sent: { label: "Sent", color: "var(--c-green)", icon: "send" },
};
export const liveStatus = (s: string) => LIVE[s] ?? STATUS[s] ?? { label: titleCase(s.replace(/_/g, " ")), color: "var(--c-gray)", icon: "circle" };

/** What you asked Chat to do, newest first. Each status is read from what the request made (the approval, task,
 *  note or message), so it moves when someone signs, finishes or replies elsewhere in HEAL. */
export function MyActivity() {
  const { approvals, tasks, go } = useHeal();
  const [tick, setTick] = useState(0);
  useEffect(() => { const i = setInterval(() => setTick((x) => x + 1), 20_000); return () => clearInterval(i); }, []);
  const { data, error } = useApi<{ items: LiaisonActivityItem[] }>(`/api/liaison/activity?t=${approvals.length}-${tasks.filter((t) => t.status === "done").length}-${tick}`);
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<"all" | "open" | "done">("all");
  const [open, setOpen] = useState<string | null>(null);
  const items = data?.items ?? [];
  const isOpen = (i: LiaisonActivityItem) => ["pending", "needs_input", "waiting", "open", "todo", "in_progress", "blocked", "draft", "suggested"].includes(i.status);
  const shown = items.filter((i) => (filter === "all" || (filter === "open") === isOpen(i))
    && `${i.label} ${i.text} ${i.summary} ${i.patient ?? ""}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="space-y-2 border-b border-line/70 p-3">
        <div className="flex items-center gap-2">
          <SearchInput value={q} onChange={setQ} placeholder="Search your requests" className="flex-1" />
          <button onClick={() => go("requests")} title="Open the full Activity page" className="flex shrink-0 items-center gap-0.5 text-caption font-semibold text-primary hover:underline">
            Full page <Icon name="open_in_full" size={14} />
          </button>
        </div>
        <Segmented value={filter} onChange={setFilter} options={[{ id: "all", label: `All ${items.length}` },
          { id: "open", label: `Open ${items.filter(isOpen).length}` }, { id: "done", label: "Finished" }]} />
      </div>
      <ul className="flex-1 overflow-y-auto p-2 scrollbar-thin">
        {error && <li className="p-3 text-caption text-critical">{error}</li>}
        {!data && !error && <li className="p-3 text-caption text-muted">Loading…</li>}
        {data && shown.length === 0 && (
          <li className="px-3 py-8 text-center text-body text-muted">{items.length ? "Nothing matches." : "Things you ask Chat to do show up here, with where they stand now."}</li>
        )}
        {shown.map((i) => {
          const s = liveStatus(i.status);
          const expanded = open === i.id;
          return (
            <li key={i.id} className={cx("rounded-xl", expanded && "bg-surface shadow-card")}>
              <button onClick={() => setOpen(expanded ? null : i.id)} aria-expanded={expanded}
                className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left hover:bg-surface">
                <span style={{ color: s.color }}><Icon name={s.icon} size={17} fill /></span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-body font-semibold">{i.label}{i.patient ? ` · ${i.patient}` : ""}</span>
                  <span className="block truncate text-caption text-muted">{s.label} · {ago(i.created_at)}</span>
                </span>
                <Icon name={expanded ? "expand_less" : "expand_more"} size={16} className="text-faint" />
              </button>
              {expanded && (
                <div className="space-y-2 px-3 pb-3 text-caption animate-rise">
                  <p className="rounded-lg bg-well px-2.5 py-1.5 text-ink-2">“{i.text}”</p>
                  <p className="leading-[18px]">{i.summary}</p>
                  <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-caption">
                    <dt className="text-muted">Now</dt><dd className="font-medium" style={{ color: s.color }}>{s.label}{i.by ? ` · ${i.by}` : ""}</dd>
                    {i.mrn && <><dt className="text-muted">Patient</dt><dd>{i.patient} <span className="font-mono text-faint">{i.mrn}</span></dd></>}
                    <dt className="text-muted">Asked as</dt><dd>{titleCase(i.role.replace(/_/g, " "))}</dd>
                    <dt className="text-muted">Reference</dt><dd className="font-mono text-muted">{i.id}</dd>
                  </dl>
                  {i.link && (
                    <button onClick={() => go(i.link!.view, i.link!.param || undefined)} className="flex items-center gap-0.5 font-semibold text-primary hover:underline">
                      {i.link.label} <Icon name="chevron_right" size={14} />
                    </button>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** `floating`: shown over the page on a phone or tablet (see Floating.tsx), so it fills its box and has no resize handle. */
export function LiaisonDrawer({ side = "right", floating = false }: { side?: Slot; floating?: boolean }) {
  const { layout, setLayout, togglePanel } = useHeal();
  const [tab, setTab] = useState<"chat" | "activity">("chat");
  // A question asked from the header goes to the chat, so the answer is not written behind the Activity tab.
  useEffect(() => { const f = () => setTab("chat"); window.addEventListener("heal:ask", f); return () => window.removeEventListener("heal:ask", f); }, []);
  const bottom = side === "bottom" && !floating;
  const width = layout.liaisonWidth;
  return (
    <aside style={floating ? undefined : bottom ? { height: layout.panelHeight } : { width }}
      className={cx("relative shrink-0 flex-col border-line/70 bg-canvas", floating ? "flex min-h-0 flex-1" : bottom ? "hidden border-t md:flex slide-from-bottom" : "hidden md:flex",
        floating ? "" : side === "right" ? "border-l slide-from-right" : side === "left" ? "border-r slide-from-left" : "")}>
      {floating ? null : bottom ? (
        <div role="separator" aria-orientation="horizontal" aria-label="Resize chat"
          onPointerDown={(e) => startDrag(e, "y", layout.panelHeight, true, (h) => setLayout({ panelHeight: snapGolden("height", clamp(h, 180, Math.round(window.innerHeight * 0.75))) }))}
          onDoubleClick={() => setLayout({ panelHeight: golden("height") })} title="Drag to resize. Double-click for the golden size."
          className="absolute inset-x-0 -top-[3px] z-10 h-1.5 cursor-row-resize transition-colors hover:bg-primary/30" />
      ) : (
        <div role="separator" aria-orientation="vertical" aria-label="Resize chat"
          onPointerDown={(e) => startDrag(e, "x", width, side === "right", (w) => setLayout({ liaisonWidth: snapGolden("liaison", clamp(w, 300, 640)) }))}
          onDoubleClick={() => setLayout({ liaisonWidth: golden("liaison") })} title="Drag to resize. Double-click for the golden size."
          className={cx("absolute inset-y-0 z-10 w-1.5 cursor-col-resize transition-colors hover:bg-primary/30", side === "right" ? "-left-[3px]" : "-right-[3px]")} />
      )}
      <div className={cx("flex shrink-0 items-center justify-between gap-2 border-b border-line/70 px-3", bottom ? "h-11" : "h-14")}>
        <div className="flex min-w-0 items-center gap-2.5">
          <Mascot size={34} />
          <div className="min-w-0 leading-tight">
            <p className="font-semibold">Chat</p>
            <p className="flex items-center gap-1 whitespace-nowrap text-caption text-muted"><Dot className="bg-sys-green" /> <span className="truncate">Routing across departments</span></p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <Segmented value={tab} onChange={setTab} options={[{ id: "chat", label: "Chat" }, { id: "activity", label: "Activity" }]} />
          <button aria-label="Hide chat" title="Hide chat" onClick={() => togglePanel("liaison")} className="fx-icon grid h-8 w-8 place-items-center rounded-full text-muted hover:bg-well hover:text-ink">
            <Icon name={floating ? "close" : bottom ? "bottom_panel_close" : side === "right" ? "right_panel_close" : "left_panel_close"} size={18} />
          </button>
        </div>
      </div>
      <div key={tab} className="flex min-h-0 flex-1 flex-col animate-rise">{tab === "chat" ? <Chat /> : <MyActivity />}</div>
    </aside>
  );
}
