"use client";
// Notifications: an inbox like email, but only for the hospital. Channels keep messages apart (General broadcasts,
// your Department, Personnel for one person, and Groups), every message carries a priority, and the list sorts by
// priority first unless you choose otherwise. HEAL's own alerts (safety blocks, sign-offs waiting for you, updates)
// sit in the same inbox. The list is compact; open a row to read it in full and reply.
import { useCallback, useEffect, useMemo, useState } from "react";
import { api, post } from "@/lib/api";
import { ago, clock } from "@/lib/format";
import { useHeal } from "@/lib/store";
import { useApi } from "@/lib/useApi";
import type { AuditEntry } from "@/lib/types";
import { Sheet } from "../overlay";
import { encounterOptions, Picker } from "../picker";
import { buildNotes, type Note } from "../shell/notifications";
import { Avatar, Button, cx, Empty, ErrorNote, Icon, inputCls } from "../ui";

export type Priority = "critical" | "urgent" | "normal" | "low";
export type Channel = "general" | "department" | "personnel" | "group";
interface Row {
  id: number; channel: Channel; target: string | null; where: string; subject: string; body: string; snippet: string; priority: Priority;
  sender: string; sender_username: string | null; sender_role: string | null; last_sender: string; created_at: string; last_activity_at: string;
  replies: number; unread: boolean; starred: boolean; archived: boolean; mine: boolean; patient: { id: number; name: string; mrn: string } | null;
}
interface Thread extends Row { messages: { id: number; sender: string; sender_username: string | null; sender_role: string | null; body: string; created_at: string; mine: boolean }[] }
interface Summary { unread: number; critical: number; channels: Record<Channel, number>; groups: Record<string, number>; starred: number; can_broadcast: boolean; department: { key: string; label: string } }
interface Group { id: number; name: string; description: string | null; icon: string; members: string[]; created_by: string | null }
export interface Directory { departments: { key: string; label: string; roles: string[] }[]; people: { username: string; name: string; role: string; role_label: string; department: string }[]; groups: Group[]; can_broadcast: boolean; my_department: string }

/** One list entry: a staff message, or one of HEAL's own alerts. */
type Item = { type: "msg"; row: Row } | { type: "alert"; note: Note; priority: Priority };

export const PRIORITY: Record<Priority, { label: string; color: string; rank: number }> = {
  critical: { label: "Critical", color: "var(--c-red)", rank: 0 }, urgent: { label: "Urgent", color: "var(--c-orange)", rank: 1 },
  normal: { label: "Normal", color: "var(--c-blue)", rank: 2 }, low: { label: "Low", color: "var(--c-gray)", rank: 3 },
};
export const CHANNEL: Record<Channel, { label: string; icon: string; hint: string }> = {
  general: { label: "General", icon: "campaign", hint: "Broadcasts to everyone in the hospital" },
  department: { label: "Department", icon: "apartment", hint: "Everyone working in your department" },
  personnel: { label: "Personnel", icon: "person", hint: "Direct messages between two people" },
  group: { label: "Groups", icon: "groups", hint: "Teams that cross departments" },
};
const SORTS = [["priority", "Priority"], ["newest", "Newest"], ["oldest", "Oldest"], ["unread", "Unread first"], ["sender", "Sender"]] as const;
type Sort = (typeof SORTS)[number][0];

/** Unread count for the navigation: staff messages plus HEAL alerts that need you. Polls every 30 seconds. */
export function useInboxCount() {
  const h = useHeal();
  const [n, setN] = useState(0);
  const [tick, setTick] = useState(0);
  useEffect(() => { const i = setInterval(() => setTick((x) => x + 1), 30_000); return () => clearInterval(i); }, []);
  useEffect(() => { api<Summary>("/api/messages/summary").then((s) => setN(s.unread)).catch(() => {}); }, [tick, h.view]);
  const alerts = buildNotes(h, []).filter((x) => x.kind !== "update" && (x.kind !== "critical" || ["pharmacist", "admin"].includes(h.role)
    || h.approvals.find((a) => a.id === x.approvalId)?.required_role === h.role)).length;
  return n + alerts;
}

function alertPriority(n: Note): Priority { return n.kind === "critical" ? "critical" : n.kind === "approval" ? "urgent" : "low"; }
const itemTime = (i: Item) => +new Date(i.type === "msg" ? i.row.last_activity_at : i.note.ts);
const itemUnread = (i: Item) => (i.type === "msg" ? i.row.unread : i.note.kind !== "update");
const itemSender = (i: Item) => (i.type === "msg" ? i.row.sender : "HEAL");

export function Inbox() {
  const h = useHeal();
  const [box, setBox] = useState<string>("inbox");
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<Sort>("priority");
  const [prio, setPrio] = useState<"" | Priority>("");
  const [tick, setTick] = useState(0);
  const [open, setOpen] = useState<string | null>(null); // "m12" or "a<noteid>"
  const [compose, setCompose] = useState<null | { channel?: Channel; target?: string }>(null);
  const [newGroup, setNewGroup] = useState(false);
  const refresh = useCallback(() => setTick((x) => x + 1), []);
  useEffect(() => { const i = setInterval(refresh, 20_000); return () => clearInterval(i); }, [refresh]);

  const serverBox = box === "alerts" ? null : box;
  const { data: rows, error } = useApi<Row[]>(serverBox ? `/api/messages?box=${encodeURIComponent(serverBox)}&sort=${sort}&q=${encodeURIComponent(q)}&priority=${prio}&t=${tick}` : null);
  const { data: summary } = useApi<Summary>(`/api/messages/summary?t=${tick}`);
  const { data: dir, reload: reloadDir } = useApi<Directory>("/api/messages/directory");
  const { data: audit } = useApi<AuditEntry[]>(`/api/activity?limit=60&t=${h.approvals.length}-${tick}`);
  const notes = useMemo(() => buildNotes(h, audit ?? []), [h, audit]);

  const items: Item[] = useMemo(() => {
    const msgs: Item[] = box === "alerts" ? [] : (rows ?? []).map((row) => ({ type: "msg", row }));
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    const alerts: Item[] = box === "inbox" || box === "alerts"
      ? notes.map((note) => ({ type: "alert" as const, note, priority: alertPriority(note) }))
        .filter((a) => (!prio || a.priority === prio) && words.every((w) => `${a.note.title} ${a.note.body}`.toLowerCase().includes(w)))
      : [];
    const all = [...msgs, ...alerts];
    const p = (i: Item) => PRIORITY[i.type === "msg" ? i.row.priority : i.priority].rank;
    all.sort((a, b) => sort === "newest" ? itemTime(b) - itemTime(a) : sort === "oldest" ? itemTime(a) - itemTime(b)
      : sort === "sender" ? itemSender(a).localeCompare(itemSender(b)) || itemTime(b) - itemTime(a)
      : sort === "unread" ? Number(itemUnread(b)) - Number(itemUnread(a)) || itemTime(b) - itemTime(a)
      : p(a) - p(b) || Number(itemUnread(b)) - Number(itemUnread(a)) || itemTime(b) - itemTime(a));
    return all;
  }, [rows, notes, box, q, prio, sort]);

  const alertCount = notes.filter((n) => n.kind !== "update").length;
  const groups = dir?.groups ?? [];
  const boxTitle = box === "inbox" ? "Inbox" : box === "alerts" ? "HEAL alerts" : box === "starred" ? "Starred" : box === "sent" ? "Sent" : box === "archived" ? "Archived"
    : box.startsWith("group:") ? groups.find((g) => `group:${g.id}` === box)?.name ?? "Group" : box === "department" ? summary?.department.label ?? "Department" : CHANNEL[box as Channel]?.label ?? box;

  async function markAll() { await post(`/api/messages/read-all?box=${encodeURIComponent(box === "alerts" ? "inbox" : box)}`, {}); refresh(); }

  const rail = (id: string, icon: string, label: string, count?: number, tone?: string) => (
    <button key={id} onClick={() => { setBox(id); setOpen(null); }} aria-current={box === id ? "page" : undefined}
      className={cx("fx-nav flex h-9 w-full items-center gap-2.5 rounded-[10px] px-2.5 text-left text-body", box === id ? "bg-primary/12 font-semibold text-ink" : "text-ink-2 hover:bg-ink/[0.05]")}>
      <Icon name={icon} size={18} className={box === id ? "text-primary" : "text-muted"} />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {!!count && <span className={cx("rounded-full px-1.5 text-caption font-bold tnum", tone ?? "bg-well text-muted")}>{count}</span>}
    </button>
  );

  return (
    <div className="-mt-1">
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-caption font-semibold uppercase tracking-[0.06em] text-faint">Inbox</p>
          <h1 className="text-display leading-8 font-bold tracking-[-0.03em]">{boxTitle}</h1>
        </div>
        <Button variant="primary" icon="edit_square" onClick={() => setCompose({})}>New message</Button>
      </div>
      <div className="grid h-[calc(100dvh-11.5rem)] min-h-[520px] overflow-hidden rounded-card bg-surface shadow-card @5xl/page:grid-cols-[13.75rem_minmax(18rem,1fr)_minmax(0,1.618fr)]">
        {/* channels */}
        <nav className="hidden flex-col gap-0.5 overflow-y-auto border-r border-line/70 p-2.5 scrollbar-thin @5xl/page:flex">
          {rail("inbox", "inbox", "Inbox", (summary?.unread ?? 0) + alertCount, summary?.critical ? "bg-sys-red text-white" : "bg-primary text-on-primary")}
          {rail("alerts", "notifications_active", "HEAL alerts", alertCount)}
          {rail("starred", "star", "Starred", summary?.starred)}
          {rail("sent", "send", "Sent")}
          {rail("archived", "archive", "Archived")}
          <p className="mt-3 mb-1 px-2.5 text-caption font-semibold uppercase tracking-[0.06em] text-faint">Channels</p>
          {rail("general", CHANNEL.general.icon, "General", summary?.channels.general)}
          {rail("department", CHANNEL.department.icon, summary?.department.label ?? "Department", summary?.channels.department)}
          {rail("personnel", CHANNEL.personnel.icon, "Personnel", summary?.channels.personnel)}
          <p className="mt-3 mb-1 flex items-center justify-between px-2.5 text-caption font-semibold uppercase tracking-[0.06em] text-faint">
            Groups <button aria-label="New group" title="New group" onClick={() => setNewGroup(true)} className="grid h-5 w-5 place-items-center rounded-full hover:bg-well hover:text-primary"><Icon name="add" size={15} /></button>
          </p>
          {groups.map((g) => rail(`group:${g.id}`, g.icon || "groups", g.name, summary?.groups[String(g.id)]))}
          {!groups.length && <p className="px-2.5 text-caption text-faint">You aren’t in a group yet.</p>}
        </nav>

        {/* list */}
        <section className={cx("flex min-h-0 flex-col border-r border-line/70", open && "hidden @5xl/page:flex")}>
          <div className="space-y-2 border-b border-line/70 p-2.5">
            <label className="flex h-9 items-center gap-2 rounded-[10px] bg-well px-2.5">
              <Icon name="search" size={17} className="text-faint" />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search messages, people, patients" className="min-w-0 flex-1 bg-transparent text-body outline-none" />
              {q && <button aria-label="Clear" onClick={() => setQ("")}><Icon name="close" size={15} className="text-faint" /></button>}
            </label>
            <div className="flex items-center gap-1.5">
              <select aria-label="Sort" value={sort} onChange={(e) => setSort(e.target.value as Sort)} className="h-8 rounded-[8px] border border-line bg-surface px-2 text-caption font-medium">
                {SORTS.map(([k, l]) => <option key={k} value={k}>Sort: {l}</option>)}
              </select>
              <select aria-label="Priority" value={prio} onChange={(e) => setPrio(e.target.value as "" | Priority)} className="h-8 rounded-[8px] border border-line bg-surface px-2 text-caption font-medium">
                <option value="">Any priority</option>
                {(Object.keys(PRIORITY) as Priority[]).map((k) => <option key={k} value={k}>{PRIORITY[k].label}</option>)}
              </select>
              <span className="flex-1" />
              <button onClick={markAll} title="Mark all as read" className="fx-icon grid h-8 w-8 place-items-center rounded-[8px] text-muted hover:bg-well hover:text-ink"><Icon name="done_all" size={18} /></button>
            </div>
            <div className="flex gap-1 overflow-x-auto @5xl/page:hidden">
              {["inbox", "alerts", "general", "department", "personnel", ...groups.map((g) => `group:${g.id}`)].map((b) => (
                <button key={b} onClick={() => setBox(b)} className={cx("whitespace-nowrap rounded-full px-2.5 py-1 text-caption font-semibold", box === b ? "bg-primary text-on-primary" : "bg-well text-muted")}>
                  {b === "alerts" ? "Alerts" : b.startsWith("group:") ? groups.find((g) => `group:${g.id}` === b)?.name : CHANNEL[b as Channel]?.label ?? "Inbox"}
                </button>
              ))}
            </div>
          </div>
          {error && <div className="p-3"><ErrorNote error={error} /></div>}
          <ul className="min-h-0 flex-1 overflow-y-auto scrollbar-thin">
            {/* "All caught up" is only true once the list has actually arrived: a failed or pending load says so. */}
            {items.length === 0 && (error
              ? <li className="px-4 py-8 text-center text-body text-muted">Messages could not be loaded, so this list is not complete.</li>
              : !rows && box !== "alerts"
                ? <li className="px-4 py-8 text-center text-body text-muted">Loading your messages…</li>
                : <Empty icon="mark_email_read" title={q ? "Nothing matches" : "You’re all caught up"}>{q ? "Try other words." : "New messages land here."}</Empty>)}
            {items.map((it) => {
              const key = it.type === "msg" ? `m${it.row.id}` : `a${it.note.id}`;
              const pr = PRIORITY[it.type === "msg" ? it.row.priority : it.priority];
              const unread = itemUnread(it);
              return (
                <li key={key}>
                  <button onClick={() => setOpen(key)} className={cx("group relative flex w-full gap-2.5 border-b border-line/50 py-2.5 pr-3 pl-4 text-left transition-colors",
                    open === key ? "bg-primary/10" : "hover:bg-canvas")}>
                    <span className="absolute top-2 bottom-2 left-1 w-[3px] rounded-full" style={{ background: pr.rank <= 1 ? pr.color : "transparent" }} />
                    {it.type === "msg" ? <Avatar name={it.row.sender} size={30} /> : (
                      <span className={cx("grid h-[30px] w-[30px] shrink-0 place-items-center rounded-full", it.note.kind === "critical" ? "bg-critical-bg text-critical" : it.note.kind === "approval" ? "bg-t2-bg text-t2" : "bg-well text-muted")}>
                        <Icon name={it.note.icon} size={16} />
                      </span>
                    )}
                    <span className="min-w-0 flex-1">
                      <span className="flex items-baseline gap-2">
                        <span className={cx("min-w-0 flex-1 truncate text-body", unread ? "font-bold text-ink" : "text-ink-2")}>
                          {it.type === "msg" ? (it.row.mine ? `To ${it.row.where}` : it.row.last_sender) : "HEAL"}
                          {it.type === "msg" && it.row.replies > 0 && <span className="ml-1 font-normal text-faint">{it.row.replies + 1}</span>}
                        </span>
                        <span className={cx("shrink-0 text-caption tnum", unread ? "font-semibold text-primary" : "text-faint")}>{ago(it.type === "msg" ? it.row.last_activity_at : it.note.ts)}</span>
                      </span>
                      <span className={cx("block truncate text-body", unread ? "font-semibold text-ink" : "text-ink-2")}>
                        {pr.rank === 0 && <span className="mr-1 font-bold text-critical">Critical ·</span>}
                        {it.type === "msg" ? it.row.subject : it.note.title}
                      </span>
                      <span className="flex items-center gap-1.5 text-caption text-muted">
                        <span className="shrink-0 rounded-[5px] bg-well px-1.5 text-caption font-semibold">{it.type === "msg" ? (it.row.channel === "department" ? it.row.where : it.row.channel === "group" ? it.row.where : CHANNEL[it.row.channel].label) : it.note.kind === "update" ? "Update" : "Alert"}</span>
                        <span className="truncate">{it.type === "msg" ? it.row.snippet : it.note.body}</span>
                      </span>
                    </span>
                    {it.type === "msg" && it.row.starred && <Icon name="star" size={15} fill className="mt-0.5 shrink-0 text-sys-orange" />}
                  </button>
                </li>
              );
            })}
          </ul>
        </section>

        {/* reading pane */}
        <section className={cx("min-h-0 flex-col", open ? "flex" : "hidden @5xl/page:flex")}>
          {open?.startsWith("m") ? <Reader key={open} id={Number(open.slice(1))} onBack={() => setOpen(null)} onChange={refresh} />
            : open?.startsWith("a") ? <AlertReader note={notes.find((n) => `a${n.id}` === open)} onBack={() => setOpen(null)} />
            : <div className="grid flex-1 place-items-center p-8 text-center"><div><Icon name="drafts" size={40} className="text-faint" /><p className="mt-2 font-medium">Pick a message to read it</p><p className="text-body text-muted">Critical and urgent ones are marked on the left edge.</p></div></div>}
        </section>
      </div>

      {compose && dir && <Compose dir={dir} start={compose} onClose={() => setCompose(null)} onSent={(id) => { setCompose(null); refresh(); setOpen(`m${id}`); }} />}
      {newGroup && dir && <NewGroup dir={dir} onClose={() => setNewGroup(false)} onMade={(g) => { setNewGroup(false); reloadDir(); setBox(`group:${g.id}`); }} />}
    </div>
  );
}

function Reader({ id, onBack, onChange }: { id: number; onBack: () => void; onChange: () => void }) {
  const h = useHeal();
  const [t, setT] = useState<Thread | null>(null);
  const [reply, setReply] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { api<Thread>(`/api/messages/${id}`).then((x) => { setT(x); onChange(); }).catch((e) => setErr(e.message)); }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  async function state(s: Partial<{ read: boolean; starred: boolean; archived: boolean }>) {
    await post(`/api/messages/${id}/state`, s);
    if (t) setT({ ...t, ...(s.starred !== undefined ? { starred: s.starred } : {}), ...(s.archived !== undefined ? { archived: s.archived } : {}) });
    onChange();
    if (s.read === false || s.archived) onBack();
  }
  async function send() {
    if (!reply.trim()) return;
    setBusy(true);
    try { setT(await post<Thread>(`/api/messages/${id}/reply`, { body: reply.trim() })); setReply(""); onChange(); } finally { setBusy(false); }
  }
  if (err) return <div className="p-4"><ErrorNote error={err} /></div>;
  if (!t) return <div className="p-6 text-muted">Opening…</div>;
  const pr = PRIORITY[t.priority];
  const icon = (name: string, label: string, onClick: () => void, on?: boolean) => (
    <button aria-label={label} title={label} onClick={onClick} className={cx("fx-icon grid h-8 w-8 place-items-center rounded-full hover:bg-well", on ? "text-sys-orange" : "text-muted hover:text-ink")}><Icon name={name} size={18} fill={on} /></button>
  );
  return (
    <>
      <header className="flex items-center gap-1 border-b border-line/70 px-3 py-2">
        <button onClick={onBack} aria-label="Back to the list" className="fx-icon grid h-8 w-8 place-items-center rounded-full text-muted hover:bg-well @5xl/page:hidden"><Icon name="arrow_back" size={18} /></button>
        <span className="flex-1" />
        {icon("star", t.starred ? "Unstar" : "Star", () => state({ starred: !t.starred }), t.starred)}
        {icon("mark_email_unread", "Mark as unread", () => state({ read: false }))}
        {icon(t.archived ? "unarchive" : "archive", t.archived ? "Move to inbox" : "Archive", () => state({ archived: !t.archived }))}
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4 scrollbar-thin animate-rise">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-caption font-bold text-white" style={{ background: pr.color }}>{pr.label}</span>
          <span className="inline-flex items-center gap-1 rounded-full bg-well px-2 py-0.5 text-caption font-semibold text-ink-2"><Icon name={CHANNEL[t.channel].icon} size={13} />{t.where}</span>
          {t.patient && <button onClick={() => h.go("patient", t.patient!.id)} className="inline-flex items-center gap-1 rounded-full bg-primary/12 px-2 py-0.5 text-caption font-semibold text-primary"><Icon name="person" size={13} />{t.patient.name}</button>}
        </div>
        <h2 className="mt-2 text-heading leading-7 font-bold tracking-[-0.02em]">{t.subject}</h2>
        <ol className="mt-4 space-y-4">
          {t.messages.map((m) => (
            <li key={m.id} className="flex gap-3">
              <Avatar name={m.sender} size={32} />
              <div className="min-w-0 flex-1">
                <p className="flex items-baseline gap-2 text-body"><span className="font-semibold">{m.mine ? "You" : m.sender}</span>
                  {m.sender_role && <span className="text-caption text-muted">{m.sender_role.replace(/_/g, " ")}</span>}
                  <span className="ml-auto text-caption text-faint tnum">{clock(m.created_at)} · {ago(m.created_at)}</span></p>
                {m.body && <p className="mt-1 whitespace-pre-wrap text-body text-ink-2">{m.body}</p>}
              </div>
            </li>
          ))}
        </ol>
      </div>
      <form onSubmit={(e) => { e.preventDefault(); send(); }} className="flex items-end gap-2 border-t border-line/70 p-3">
        <textarea value={reply} onChange={(e) => setReply(e.target.value)} rows={1} placeholder={`Reply to ${t.channel === "personnel" ? (t.mine ? t.where : t.sender) : t.where}`}
          onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) send(); }}
          className="max-h-40 min-h-10 flex-1 resize-none rounded-[12px] border border-line bg-canvas px-3 py-2 text-body outline-none [field-sizing:content] focus:border-primary" />
        <Button variant="primary" icon="send" disabled={busy || !reply.trim()} type="submit">Reply</Button>
      </form>
    </>
  );
}

function AlertReader({ note, onBack }: { note?: Note; onBack: () => void }) {
  const h = useHeal();
  if (!note) return <div className="p-6 text-muted">This alert has cleared.</div>;
  return (
    <div className="flex-1 overflow-y-auto px-5 py-4 animate-rise">
      <button onClick={onBack} className="mb-2 flex items-center gap-1 text-body text-muted @5xl/page:hidden"><Icon name="arrow_back" size={16} />Back</button>
      <span className={cx("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-caption font-bold", note.kind === "critical" ? "bg-critical-bg text-critical" : note.kind === "approval" ? "bg-t2-bg text-t2" : "bg-well text-muted")}>
        <Icon name={note.icon} size={13} />{note.kind === "critical" ? "Safety block" : note.kind === "approval" ? "Needs your sign-off" : "Update"}
      </span>
      <h2 className="mt-2 text-heading leading-7 font-bold tracking-[-0.02em]">{note.title}</h2>
      <p className="mt-1 text-caption text-faint">From HEAL · {ago(note.ts)}</p>
      <p className="mt-3 text-body text-ink-2">{note.body}</p>
      <div className="mt-4 flex gap-2">
        {note.approvalId && <Button variant="primary" icon="task_alt" onClick={() => h.go("approvals", note.approvalId)}>Review</Button>}
        {note.patientId && <Button icon="person" onClick={() => h.go("patient", note.patientId!)}>Open patient</Button>}
      </div>
    </div>
  );
}

function Compose({ dir, start, onClose, onSent }: { dir: Directory; start: { channel?: Channel; target?: string }; onClose: () => void; onSent: (id: number) => void }) {
  const h = useHeal();
  const [channel, setChannel] = useState<Channel>(start.channel ?? "department");
  const [target, setTarget] = useState(start.target ?? (channel === "department" ? dir.my_department : ""));
  const [priority, setPriority] = useState<Priority>("normal");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [patient, setPatient] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const pick = (c: Channel) => { setChannel(c); setTarget(c === "department" ? dir.my_department : ""); };
  const enc = h.encounters.find((e) => String(e.id) === patient);
  const ready = subject.trim() && (channel === "general" || target);
  async function send() {
    setBusy(true); setErr(null);
    try {
      const r = await post<{ id: number }>("/api/messages", { channel, target: channel === "general" ? null : target, subject, body, priority, patient_id: enc?.patient_id ?? null });
      onSent(r.id);
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }
  const options = channel === "department" ? dir.departments.map((d) => ({ value: d.key, label: d.label, sub: d.key === dir.my_department ? "Your department" : undefined }))
    : channel === "personnel" ? dir.people.map((p) => ({ value: p.username, label: p.name, sub: p.role_label, group: dir.departments.find((d) => d.key === p.department)?.label }))
    : channel === "group" ? dir.groups.map((g) => ({ value: String(g.id), label: g.name, sub: `${g.members.length} members` })) : [];
  return (
    <Sheet open onClose={onClose} width={560} title="New message" subtitle={CHANNEL[channel].hint}>
      <div className="space-y-4">
        <div className="grid grid-cols-4 gap-1.5">
          {(Object.keys(CHANNEL) as Channel[]).map((c) => {
            const off = c === "general" && !dir.can_broadcast;
            return (
              <button key={c} disabled={off} onClick={() => pick(c)} title={off ? "Only the administrator and team leads post to everyone" : CHANNEL[c].hint}
                className={cx("fx-toggle flex flex-col items-center gap-1 rounded-[12px] border py-2.5 text-caption font-semibold disabled:opacity-35",
                  channel === c ? "border-primary bg-primary/12 text-ink" : "border-line bg-surface text-ink-2 hover:border-line-strong")}>
                <Icon name={CHANNEL[c].icon} size={20} className={channel === c ? "text-primary" : "text-muted"} />{CHANNEL[c].label}
              </button>
            );
          })}
        </div>
        {channel !== "general" && (
          <div><p className="mb-1 text-caption font-medium text-ink-2">{channel === "department" ? "Department" : channel === "personnel" ? "Person" : "Group"}</p>
            <Picker value={target} onChange={setTarget} options={options} placeholder={channel === "personnel" ? "Who to?" : "Choose…"} /></div>
        )}
        <div><p className="mb-1 text-caption font-medium text-ink-2">Priority</p>
          <div className="grid grid-cols-4 gap-1.5">
            {(Object.keys(PRIORITY) as Priority[]).map((k) => (
              <button key={k} onClick={() => setPriority(k)} className={cx("fx-toggle flex items-center justify-center gap-1.5 rounded-[10px] border py-2 text-body font-semibold",
                priority === k ? "border-transparent text-white" : "border-line bg-surface text-ink-2")} style={priority === k ? { background: PRIORITY[k].color } : undefined}>
                {priority !== k && <span className="h-2 w-2 rounded-full" style={{ background: PRIORITY[k].color }} />}{PRIORITY[k].label}
              </button>
            ))}
          </div>
          {priority === "critical" && <p className="mt-1.5 text-caption text-critical">Critical goes to the top of everyone’s list. Use it for things that can’t wait.</p>}
        </div>
        <input value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Subject" className={cx(inputCls, "h-11 font-semibold")} maxLength={200} />
        <textarea value={body} onChange={(e) => setBody(e.target.value)} rows={5} placeholder="Message" className={cx(inputCls, "h-auto py-2.5")} />
        <div><p className="mb-1 text-caption font-medium text-ink-2">About a patient (optional)</p>
          <Picker value={patient} onChange={setPatient} options={encounterOptions(h)} allowClear placeholder="No patient" /></div>
        {err && <ErrorNote error={err} />}
        <Button variant="primary" icon="send" className="w-full" disabled={!ready || busy} onClick={send}>{busy ? "Sending…" : "Send"}</Button>
      </div>
    </Sheet>
  );
}

function NewGroup({ dir, onClose, onMade }: { dir: Directory; onClose: () => void; onMade: (g: Group) => void }) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [members, setMembers] = useState<string[]>([]);
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const people = dir.people.filter((p) => `${p.name} ${p.role_label}`.toLowerCase().includes(q.toLowerCase()));
  async function make() {
    setBusy(true);
    try { onMade(await post<Group>("/api/message-groups", { name, description, members })); } finally { setBusy(false); }
  }
  return (
    <Sheet open onClose={onClose} width={520} title="New group" subtitle="For a team that crosses departments. You are added automatically.">
      <div className="space-y-3">
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Group name, e.g. Night shift ED" className={cx(inputCls, "h-11 font-semibold")} />
        <input value={description} onChange={(e) => setDescription(e.target.value)} placeholder="What it is for (optional)" className={inputCls} />
        <div className="flex items-center justify-between"><p className="text-caption font-medium text-ink-2">Members</p><span className="text-caption text-muted tnum">{members.length} chosen</span></div>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find people" className={inputCls} />
        <ul className="max-h-[40dvh] overflow-y-auto rounded-[12px] border border-line scrollbar-thin">
          {people.map((p) => {
            const on = members.includes(p.username);
            return (
              <li key={p.username}>
                <button onClick={() => setMembers(on ? members.filter((x) => x !== p.username) : [...members, p.username])} className="flex w-full items-center gap-3 border-b border-line/60 px-3 py-2 text-left hover:bg-canvas">
                  <span className={cx("grid h-5 w-5 place-items-center rounded-[6px] border-2", on ? "border-primary bg-primary text-on-primary" : "border-line-strong")}>{on && <Icon name="check" size={14} />}</span>
                  <span className="min-w-0 flex-1"><span className="block truncate text-body font-medium">{p.name}</span><span className="block truncate text-caption text-muted">{p.role_label}</span></span>
                </button>
              </li>
            );
          })}
        </ul>
        <Button variant="primary" icon="group_add" className="w-full" disabled={busy || name.trim().length < 2 || !members.length} onClick={make}>Create group</Button>
      </div>
    </Sheet>
  );
}

