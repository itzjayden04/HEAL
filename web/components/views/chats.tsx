"use client";
// Conversations: two people, or one team, talking about a patient. The messages are the same ones the mailbox shows,
// read as a chat. A card in a chat points at a real order, job or bed, so it always shows where that thing is now.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "@/lib/api";
import { age, ago, clock } from "@/lib/format";
import { useHeal } from "@/lib/store";
import type { AuditEntry } from "@/lib/types";
import { useApi } from "@/lib/useApi";
import { describeApproval } from "../clinical";
import { BED_LOOK } from "../floor";
import { SafetyStrip, VitalChips } from "../genes";
import { patientOptions, Picker } from "../picker";
import { buildNotes } from "../shell/notifications";
import { SkeletonChat, SkeletonRows } from "../skeleton";
import { Avatar, Button, cx, Empty, ErrorNote, Icon, Info, SearchInput, Segmented, StatusPill, Pill } from "../ui";
import { Mailbox, NewGroup, type Directory, type Priority } from "./inbox";

interface ChatRow { key: string; last: string; last_by: string; mine: boolean; at: string; unread: number; critical: boolean }
interface CardRef { kind: "order" | "task" | "bed"; id: number }
interface Line {
  id: number; sender: string; sender_username: string | null; sender_role: string | null; subject: string | null; body: string; priority: Priority;
  card: CardRef | null; created_at: string; mine: boolean; patient: { id: number; name: string; mrn: string } | null;
}
interface Face { name: string; sub: string; icon?: string; online?: boolean; kind: "person" | "team" }

const ALERTS = "alerts";
const FILTERS = [{ id: "all", label: "All" }, { id: "unread", label: "Unread" }, { id: "person", label: "People" }, { id: "team", label: "Teams" }] as const;
type Filter = (typeof FILTERS)[number]["id"];

export function Inbox() {
  const [as, setAs] = useState<"chats" | "mail">("chats");
  const switcher = <Segmented value={as} onChange={setAs} options={[{ id: "chats", label: "Chats" }, { id: "mail", label: "Mailbox" }]} />;
  return as === "mail" ? <Mailbox switcher={switcher} /> : <Chats switcher={switcher} />;
}

function Chats({ switcher }: { switcher: React.ReactNode }) {
  const h = useHeal();
  // "#notifications/p:pharmacist" opens that chat; "#notifications/about-12" starts one about that patient.
  const about = h.param?.startsWith("about-") ? Number(h.param.slice(6)) : null;
  const [open, setOpen] = useState<string | null>(h.param && !about ? decodeURIComponent(h.param) : null);
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<Filter>(about ? "person" : "all");
  const [group, setGroup] = useState(false);
  const [tick, setTick] = useState(0);
  const refresh = useCallback(() => setTick((x) => x + 1), []);
  useEffect(() => { const i = setInterval(refresh, 10_000); return () => clearInterval(i); }, [refresh]);
  const { data: rows, error } = useApi<ChatRow[]>(`/api/messages/chats?t=${tick}`);
  const { data: dir, reload: reloadDir } = useApi<Directory>("/api/messages/directory");
  const { data: audit } = useApi<AuditEntry[]>("/api/activity?limit=60");
  const alerts = useMemo(() => buildNotes(h, audit ?? []).filter((n) => n.kind !== "update"), [h, audit]);

  const face = useCallback((key: string): Face => {
    const id = key.slice(2);
    if (key === "all") return { name: "Everyone", sub: "Announcements", icon: "campaign", kind: "team" };
    if (key.startsWith("p:")) { const p = dir?.people.find((x) => x.username === id); return { name: p?.name ?? id, sub: p && p.role_label !== p.name ? p.role_label : dir?.departments.find((d) => d.key === p?.department)?.label ?? "Staff", online: p?.online, kind: "person" }; }
    if (key.startsWith("d:")) return { name: dir?.departments.find((x) => x.key === id)?.label ?? id, sub: "Department", icon: "apartment", kind: "team" };
    const g = dir?.groups.find((x) => String(x.id) === id);
    return { name: g?.name ?? "Group", sub: g ? `${g.members.length} members` : "Group", icon: g?.icon || "groups", kind: "team" };
  }, [dir]);

  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const hit = (s: string) => words.every((w) => s.toLowerCase().includes(w));
  const list = (rows ?? []).filter((r) => { const f = face(r.key); return (filter === "all" || (filter === "unread" ? r.unread > 0 : f.kind === filter)) && hit(`${f.name} ${f.sub} ${r.last}`); });
  // Everyone else you can write to, once you search or ask for people or teams.
  const have = new Set((rows ?? []).map((r) => r.key));
  const others = !dir || filter === "unread" || (filter === "all" && !q) ? [] : [
    ...(filter !== "team" ? dir.people.map((p) => `p:${p.username}`) : []),
    ...(filter !== "person" ? [...dir.departments.map((d) => `d:${d.key}`), ...dir.groups.map((g) => `g:${g.id}`)] : []),
  ].filter((k) => !have.has(k) && hit(`${face(k).name} ${face(k).sub}`)).sort((a, b) => Number(!!face(b).online) - Number(!!face(a).online)).slice(0, 30);

  const row = (key: string, f: Face, r?: ChatRow) => (
    <li key={key}>
      <button onClick={() => setOpen(key)} aria-current={open === key || undefined}
        className={cx("flex w-full items-center gap-3 rounded-[14px] px-2.5 py-2.5 text-left", open === key ? "bg-primary-soft" : "hover:bg-well")}>
        <FaceIcon f={f} size={42} />
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline gap-2">
            <span className={cx("min-w-0 flex-1 truncate text-body", r?.unread ? "font-bold" : "font-semibold")}>{f.name}</span>
            {r && <span className="shrink-0 text-caption text-muted tnum">{ago(r.at).replace(" ago", "")}</span>}
          </span>
          <span className="flex items-center gap-2">
            <span className={cx("min-w-0 flex-1 truncate text-caption", r?.unread ? "font-semibold text-ink" : "text-muted")}>{r ? `${r.mine ? "You: " : f.kind === "team" ? `${r.last_by}: ` : ""}${r.last}` : f.sub}</span>
            {!!r?.unread && <span className={cx("grid h-5 min-w-5 shrink-0 place-items-center rounded-full px-1.5 text-caption font-bold tnum", r.critical ? "bg-critical text-surface" : "bg-primary text-on-primary")}>{r.unread}</span>}
          </span>
        </span>
      </button>
    </li>
  );

  return (
    <div className="-mt-1">
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-caption font-semibold uppercase tracking-[0.06em] text-primary">Inbox</p>
          <h1 className="flex items-center gap-2 text-display leading-8 font-bold tracking-[-0.03em]">Messages<Info label="About messages" below text="Staff only. Patients do not see these. A card in a chat always shows where the order, job or bed is now." /></h1>
        </div>
        <div className="flex items-center gap-2">{switcher}<Button icon="group_add" onClick={() => setGroup(true)}>New group</Button></div>
      </div>
      {error && <div className="mb-3"><ErrorNote error={error} /></div>}
      <div className="grid h-[calc(100dvh-16.5rem)] min-h-[380px] gap-4 @4xl/page:h-[calc(100dvh-11.5rem)] @4xl/page:min-h-[520px] @4xl/page:grid-cols-[19rem_minmax(0,1fr)]">
        <aside className={cx("flex min-h-0 flex-col rounded-card bg-surface shadow-card", open && "hidden @4xl/page:flex")}>
          <div className="space-y-2.5 p-3 pb-2">
            <SearchInput value={q} onChange={setQ} placeholder="People, teams or words" />
            <div className="flex gap-1.5 overflow-x-auto scrollbar-none">
              {FILTERS.map((f) => <button key={f.id} onClick={() => setFilter(f.id)} aria-pressed={filter === f.id}
                className={cx("fx-toggle whitespace-nowrap rounded-full px-3 py-1 coarse:min-h-11 text-caption font-semibold", filter === f.id ? "bg-primary text-on-primary" : "bg-well text-muted hover:text-ink")}>{f.label}</button>)}
            </div>
          </div>
          <ul className="min-h-0 flex-1 overflow-y-auto px-2 pb-2 scrollbar-thin">
            {alerts.length > 0 && filter !== "person" && filter !== "team" && !q && row(ALERTS, { name: "HEAL alerts", sub: "", icon: "notifications_active", kind: "person" },
              { key: ALERTS, last: alerts[0].title, last_by: "HEAL", mine: false, at: alerts[0].ts, unread: alerts.length, critical: alerts.some((a) => a.kind === "critical") })}
            {list.map((r) => row(r.key, face(r.key), r.key === open ? { ...r, unread: 0 } : r))}
            {others.length > 0 && <li className="px-2.5 pt-3 pb-1 text-caption font-semibold uppercase tracking-[0.06em] text-faint">Start a chat</li>}
            {others.map((k) => row(k, face(k)))}
            {rows && !list.length && !others.length && (alerts.length === 0 || q || filter !== "all") && <li className="px-3 py-8 text-center text-muted">{filter === "unread" ? "All read." : "Nobody matches."}</li>}
            {!rows && !error && <li><SkeletonRows n={7} round className="px-2" /></li>}
          </ul>
        </aside>
        <section className={cx("min-h-0", !open && "hidden @4xl/page:block")}>
          {open === ALERTS ? <Alerts notes={alerts} onBack={() => setOpen(null)} />
            : open && dir ? <Room key={open} id={open} face={face(open)} dir={dir} about={about} tick={tick} onBack={() => setOpen(null)} onSent={refresh} />
            : <div className="grid h-full place-items-center rounded-card border border-dashed border-line-strong"><Empty icon="forum" title={about ? `Who do you want to ask about ${h.patient(about)?.full_name ?? "this patient"}?` : "Pick a chat"}>Search a name or a team to start one.</Empty></div>}
        </section>
      </div>
      {group && dir && <NewGroup dir={dir} onClose={() => setGroup(false)} onMade={(g) => { setGroup(false); reloadDir(); setOpen(`g:${g.id}`); }} />}
    </div>
  );
}

function FaceIcon({ f, size }: { f: Face; size: number }) {
  return (
    <span className="relative shrink-0">
      {f.icon ? <span className="grid place-items-center rounded-full bg-primary-soft text-primary" style={{ width: size, height: size }}><Icon name={f.icon} size={size * 0.5} /></span> : <Avatar name={f.name} size={size} />}
      {f.online && <span className="absolute right-0 bottom-0 h-3 w-3 rounded-full border-2 border-surface bg-sys-green"><span className="sr-only">Signed in</span></span>}
    </span>
  );
}

const QUICK = ["On my way", "Done", "Please call me", "Can you check this?"];

function Room({ id, face, dir, about, tick, onBack, onSent }: { id: string; face: Face; dir: Directory; about: number | null; tick: number; onBack: () => void; onSent: () => void }) {
  const h = useHeal();
  const [n, setN] = useState(0);
  const { data: lines, error } = useApi<Line[]>(`/api/messages/chats/${encodeURIComponent(id)}?t=${tick}-${n}`);
  const [text, setText] = useState("");
  const [patient, setPatient] = useState(about ? String(about) : "");
  const [card, setCard] = useState<CardRef | null>(null);
  const [critical, setCritical] = useState(false);
  const [tools, setTools] = useState(!!about);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const count = lines?.length ?? 0;
  useEffect(() => { const box = end.current?.parentElement; if (box) box.scrollTop = box.scrollHeight; }, [count]);

  const pid = patient ? Number(patient) : null;
  const enc = pid ? h.encounterOf(pid) : undefined;
  const things: CardRef[] = pid ? [
    ...h.approvals.filter((a) => a.patient_id === pid).map((a) => ({ kind: "order" as const, id: a.id })),
    ...h.tasks.filter((t) => enc && t.encounter_id === enc.id && t.status !== "done").map((t) => ({ kind: "task" as const, id: t.id })),
    ...(enc?.bed_id ? [{ kind: "bed" as const, id: enc.bed_id }] : []),
  ] : [];
  const topic = [...(lines ?? [])].reverse().find((l) => l.patient)?.patient?.id ?? pid;
  const mute = id === "all" && !dir.can_broadcast;

  async function send() {
    const body = text.trim();
    if ((!body && !card) || busy) return;
    setBusy(true); setErr(null);
    const [k, target] = id === "all" ? ["all", null] : [id[0], id.slice(2)];
    const channel = { p: "personnel", d: "department", g: "group", all: "general" }[k];
    const first = body || (pid ? `About ${h.patient(pid)?.full_name}` : "Message");
    try {
      await api("/api/messages?chat=1", { method: "POST", body: JSON.stringify({ channel, target, subject: first.length > 80 ? `${first.slice(0, 77)}…` : first, body, priority: critical ? "critical" : "normal", patient_id: pid, card }) });
      setText(""); setCard(null); setCritical(false); setPatient(""); setTools(false); setN((x) => x + 1); onSent();
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }

  return (
    <div className={cx("grid h-full min-h-0 gap-4", !!topic && "@5xl/page:grid-cols-[minmax(0,1fr)_15rem]")}>
      <div className="flex min-h-0 flex-col overflow-hidden rounded-card bg-surface shadow-card">
        <header className="tint tint-fill flex items-center gap-3 px-4 py-3">
          <button onClick={onBack} aria-label="Back to chats" className="fx-icon grid h-9 w-9 coarse:h-11 coarse:w-11 place-items-center rounded-full @4xl/page:hidden"><Icon name="arrow_back" size={20} /></button>
          <FaceIcon f={face} size={42} />
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-title font-bold">{face.name}</h2>
            <p className="truncate text-caption text-ink-2">{face.kind === "person" ? `${face.sub} · ${face.online ? "signed in" : "not signed in"}` : face.sub}</p>
          </div>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 scrollbar-thin" role="log" aria-label={`Chat with ${face.name}`}>
          {error && <ErrorNote error={error} />}
          {!lines && !error && <SkeletonChat />}
          {lines && !lines.length && <p className="py-10 text-center text-muted">No messages yet. Say hello, or add a patient below.</p>}
          {lines?.map((l, i) => {
            const prev = lines[i - 1];
            const day = new Date(l.created_at).toDateString(), newDay = !prev || new Date(prev.created_at).toDateString() !== day;
            const same = !newDay && prev?.sender_username === l.sender_username && +new Date(l.created_at) - +new Date(prev.created_at) < 300_000;
            const heading = l.subject && l.body && !l.body.startsWith(l.subject.replace(/…$/, "")) ? l.subject : null;
            return (
              <div key={l.id}>
                {newDay && <p className="my-3 text-center text-caption text-muted">{day === new Date().toDateString() ? "Today" : new Date(l.created_at).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" })}</p>}
                <div className={cx("bubble-in flex items-end gap-2", l.mine && "flex-row-reverse", same ? "mt-1" : "mt-4")}>
                  {!l.mine && (same ? <span className="w-8 shrink-0" /> : <Avatar name={l.sender} size={32} />)}
                  <div className={cx("flex max-w-[78%] flex-col gap-1", l.mine ? "items-end" : "items-start")}>
                    {!same && <p className="px-1 text-caption text-muted">{l.mine ? "You" : l.sender} · <span className="tnum">{clock(l.created_at)}</span></p>}
                    {l.priority === "critical" && <Pill tone="critical" icon="priority_high">Critical</Pill>}
                    {(l.body || !l.card) && (
                      <div className={cx("rounded-[18px] px-3.5 py-2 text-body whitespace-pre-wrap break-words", l.mine ? "rounded-br-[6px] bg-primary text-on-primary" : "rounded-bl-[6px] bg-well text-ink", l.priority === "critical" && "ring-2 ring-critical")}>
                        {heading && <b className="block">{heading}</b>}{l.body || l.subject}
                      </div>
                    )}
                    {l.patient && <button onClick={() => h.go("patient", l.patient!.id)} className="flex items-center gap-1.5 rounded-full border border-line bg-surface px-2.5 py-1 coarse:min-h-11 text-caption font-semibold text-primary hover:bg-well"><Icon name="person" size={14} />{l.patient.name}</button>}
                    {l.card && <LiveCard c={l.card} />}
                  </div>
                </div>
              </div>
            );
          })}
          <div ref={end} />
        </div>
        {mute ? <p className="border-t border-line px-4 py-3 text-center text-caption text-muted">Only team leads can post to everyone.</p> : (
          <form onSubmit={(e) => { e.preventDefault(); send(); }} className="border-t border-line p-3">
            {tools && (
              <div className="mb-2.5 space-y-2 rounded-[14px] bg-well p-2.5 animate-rise">
                <Picker value={patient} onChange={(v) => { setPatient(v); setCard(null); }} options={patientOptions(h)} allowClear placeholder="About a patient" />
                {things.length > 0 && (
                  <div role="group" aria-label="Attach a card" className="flex flex-wrap gap-1.5">
                    {things.slice(0, 8).map((t) => { const on = card?.kind === t.kind && card.id === t.id, w = describe(t, h); return w && (
                      <button type="button" key={`${t.kind}${t.id}`} aria-pressed={on} onClick={() => setCard(on ? null : t)} className={cx("fx-toggle flex max-w-full items-center gap-1.5 rounded-full border px-2.5 py-1 coarse:min-h-11 text-caption font-medium", on ? "border-primary bg-primary-soft text-primary" : "border-line bg-surface text-ink-2")}>
                        <Icon name={w.icon} size={14} /><span className="truncate">{w.title}</span>
                      </button>); })}
                  </div>
                )}
              </div>
            )}
            {!text && !tools && <div className="mb-2 flex gap-1.5 overflow-x-auto scrollbar-none">{QUICK.map((x) => <button type="button" key={x} onClick={() => setText(x)} className="fx-soft shrink-0 whitespace-nowrap rounded-full border border-line px-3 py-1 coarse:min-h-11 text-caption font-medium text-ink-2">{x}</button>)}</div>}
            {err && <div className="mb-2"><ErrorNote error={err} /></div>}
            <div className="flex items-end gap-1.5">
              <RoundBtn icon="add" label="Add a patient, order, job or bed" on={tools} onClick={() => setTools(!tools)} />
              <RoundBtn icon="priority_high" label="Mark as critical" on={critical} red onClick={() => setCritical(!critical)} />
              <textarea value={text} onChange={(e) => setText(e.target.value)} rows={1} aria-label={`Message ${face.name}`} placeholder={critical ? "Critical message" : `Message ${face.name}`}
                onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } }}
                className="max-h-36 min-h-10 coarse:min-h-11 flex-1 resize-none rounded-[20px] border border-line bg-well px-4 py-2 text-body [field-sizing:content]" />
              <button type="submit" aria-label="Send" disabled={busy || (!text.trim() && !card)} className="fx-primary grid h-10 w-10 coarse:h-11 coarse:w-11 shrink-0 place-items-center rounded-full bg-primary text-on-primary disabled:opacity-40"><Icon name="send" size={19} fill /></button>
            </div>
          </form>
        )}
      </div>
      {!!topic && <About id={topic} />}
    </div>
  );
}

function RoundBtn({ icon, label, on, red, onClick }: { icon: string; label: string; on: boolean; red?: boolean; onClick: () => void }) {
  return <button type="button" aria-label={label} title={label} aria-pressed={on} onClick={onClick}
    className={cx("fx-icon grid h-10 w-10 coarse:h-11 coarse:w-11 shrink-0 place-items-center rounded-full", on ? (red ? "bg-critical-bg text-critical" : "bg-primary-soft text-primary") : "text-muted hover:bg-well hover:text-ink")}><Icon name={icon} size={20} /></button>;
}

/** What a card points at, in words, as this reader is allowed to see it. Null when it is gone or not theirs to see. */
function describe(c: CardRef, h: ReturnType<typeof useHeal>) {
  if (c.kind === "order") {
    const a = h.approvals.find((x) => x.id === c.id);
    if (!a) return null;
    const d = describeApproval(a), bad = Boolean(a.payload.contraindicated || a.safety?.blocked), med = a.action === "medication_order";
    return { icon: bad ? "block" : d.icon, kind: d.kind, title: bad ? `Do not give ${a.payload.drug}` : d.title, who: a.patient_id, bad,
      state: a.status === "pending" ? (bad ? "Blocked. It cannot be signed." : "Needs a signature") : a.status !== "approved" ? `Order ${a.status}` : !med ? "Signed" : a.payload.verified_by ? "Checked by pharmacy" : "Signed, waiting for pharmacy",
      steps: med && !bad && ["pending", "approved"].includes(a.status) ? [true, a.status === "approved", Boolean(a.payload.verified_by)] : null, open: () => (a.status === "pending" && a.required_role === h.role ? h.go("approvals", a.id) : a.patient_id && h.go("patient", a.patient_id)) };
  }
  if (c.kind === "task") {
    const t = h.tasks.find((x) => x.id === c.id);
    return t ? { icon: "checklist", kind: "Job", title: t.title, who: h.encounters.find((e) => e.id === t.encounter_id)?.patient_id ?? null, bad: false, state: t.status, pill: true, steps: null, open: () => h.go("tasks", t.id) } : null;
  }
  const b = h.bed(c.id);
  return b ? { icon: "bed", kind: "Bed", title: `${b.ward} ${b.label}`, who: b.patient_id, bad: false, state: BED_LOOK[b.status]?.label ?? b.status, steps: null, open: () => h.go("beds") } : null;
}

function LiveCard({ c }: { c: CardRef }) {
  const h = useHeal();
  const d = describe(c, h);
  if (!d) return <p className="rounded-[14px] border border-dashed border-line-strong px-3 py-2 text-caption text-muted">This card is closed, or not shown for your role.</p>;
  return (
    <button onClick={d.open} className={cx("fx-soft w-72 max-w-full rounded-[16px] border p-3 text-left shadow-card", d.bad ? "border-critical-line bg-critical-bg" : "border-line bg-surface")}>
      <span className="flex items-center gap-2.5">
        <span className={cx("grid h-10 w-10 shrink-0 place-items-center rounded-[12px]", d.bad ? "bg-critical text-surface" : "bg-primary-soft text-primary")}><Icon name={d.icon} size={21} /></span>
        <span className="min-w-0 flex-1">
          <span className="block text-caption text-muted">{d.kind}{d.who ? ` · ${h.patient(d.who)?.full_name ?? ""}` : ""}</span>
          <span className={cx("block font-semibold", d.bad && "text-critical")}>{d.title}</span>
        </span>
      </span>
      {d.steps && <span aria-hidden className="mt-2.5 flex gap-1">{d.steps.map((on, i) => <span key={i} className="h-1.5 flex-1 rounded-full" style={{ background: on ? "var(--v-a)" : "var(--v-track)" }} />)}</span>}
      <span className="mt-2 flex items-center justify-between text-caption">{"pill" in d ? <StatusPill status={d.state} /> : <span className="font-medium text-ink-2">{d.state}</span>}<span className="flex items-center font-semibold text-primary">Open<Icon name="chevron_right" size={15} /></span></span>
    </button>
  );
}

/** Who the chat is about, so nobody has to ask for the allergies twice. */
function About({ id }: { id: number }) {
  const h = useHeal();
  const p = h.patient(id), e = h.encounterOf(id);
  if (!p) return null;
  return (
    <aside className="hidden min-h-0 overflow-y-auto rounded-card bg-surface p-4 shadow-card scrollbar-thin @5xl/page:block">
      <p className="text-caption font-semibold uppercase tracking-[0.06em] text-primary">Talking about</p>
      <div className="mt-3 text-center"><span className="inline-block"><Avatar name={p.full_name} size={60} /></span><p className="mt-2 text-title font-bold">{p.full_name}</p><p className="text-caption text-muted">{p.mrn} · {age(p.date_of_birth)}{p.sex}</p>
        <p className="mt-1 text-body text-ink-2">{e?.chief_complaint ?? "Not in hospital"}</p></div>
      <div className="mt-4 space-y-3"><SafetyStrip p={p} />{e && <VitalChips vitals={e.vitals} />}</div>
      <Button className="mt-4 w-full" icon="person" onClick={() => h.go("patient", p.id)}>Open record</Button>
    </aside>
  );
}

function Alerts({ notes, onBack }: { notes: ReturnType<typeof buildNotes>; onBack: () => void }) {
  const h = useHeal();
  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden rounded-card bg-surface shadow-card">
      <header className="tint tint-fill flex items-center gap-3 px-4 py-3">
        <button onClick={onBack} aria-label="Back to chats" className="fx-icon grid h-9 w-9 coarse:h-11 coarse:w-11 place-items-center rounded-full @4xl/page:hidden"><Icon name="arrow_back" size={20} /></button>
        <FaceIcon f={{ name: "HEAL", sub: "", icon: "notifications_active", kind: "team" }} size={42} />
        <div><h2 className="text-title font-bold">HEAL alerts</h2><p className="text-caption text-ink-2">{notes.length} open</p></div>
      </header>
      <ul className="min-h-0 flex-1 space-y-2.5 overflow-y-auto p-4 scrollbar-thin">
        {!notes.length && <li><Empty title="No open alerts" /></li>}
        {notes.map((n) => (
          <li key={n.id} className={cx("max-w-xl rounded-[18px] rounded-bl-[6px] border p-3.5", n.kind === "critical" ? "border-critical-line bg-critical-bg" : "border-t2-line bg-t2-bg")}>
            <p className={cx("flex items-start gap-2 font-semibold", n.kind === "critical" ? "text-critical" : "text-t2")}><Icon name={n.icon} size={19} /><span className="flex-1">{n.title}</span><span className="text-caption font-medium text-muted tnum">{ago(n.ts)}</span></p>
            <p className="mt-1 text-body text-ink-2">{n.body}</p>
            <div className="mt-2.5 flex gap-2">
              {n.approvalId && <Button size="sm" variant="primary" onClick={() => h.go("approvals", n.approvalId)}>Review</Button>}
              {n.patientId && <Button size="sm" onClick={() => h.go("patient", n.patientId!)}>Open patient</Button>}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
