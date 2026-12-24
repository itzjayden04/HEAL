"use client";
// Task List: the team's to-dos, laid out like a personal focus app (Microsoft To Do, Things).
//   left    five lists (My Day, Important, Scheduled, My team, All), with the per-team lists behind a disclosure
//   middle  a quick-add bar, then compact rows: tick circle, title, one line of meta, star. Completed folds away.
//           Scheduled reads the same tasks three ways: as rows, as one day by the hour, or as the month (schedule.tsx).
//   right   the open task: steps, My Day, due time, priority, note, who asked, what it waits on.
// Star and My Day are personal (kept per person on the server); steps, note, due time and priority are shared
// with the team doing the task and the person who asked for it.
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { patch, post } from "@/lib/api";
import { PHARMACY_WAIT, pharmacyVerified, waitingForPharmacy } from "@/lib/dose";
import { ago, clock, minutesSince, duration, titleCase } from "@/lib/format";
import { DEPARTMENT_LABEL, ROLE_LABEL } from "@/lib/roles";
import { nextFree, onDay, overdue, prio, startOfDay } from "@/lib/schedule";
import { useHeal } from "@/lib/store";
import { toast } from "@/lib/toast";
import { useApi } from "@/lib/useApi";
import type { FulfilForm, Task, TaskStep } from "@/lib/types";
import { Sheet } from "../overlay";
import { genesFor, openOnClinical, useGeneAlerts } from "../genes";
import { answerLines, BedPicker, ChoiceForm } from "../stay";
import { Button, cx, ErrorNote, Icon, IconTile, Info, inputCls, Ring, Segmented } from "../ui";
import { type Blocker, blockerFor } from "./profile";
import { Calendar, DayAgenda, Planner, type Schedule, Unscheduled } from "./schedule";
import type { Answers } from "./steps";

type Prio = "routine" | "urgent" | "stat";
const PRIO_RANK: Record<Prio, number> = { stat: 0, urgent: 1, routine: 2 };
const PRIO: Record<Prio, { label: string; cls: string; ring: string }> = {
  stat: { label: "Now", cls: "bg-critical-bg text-critical", ring: "border-sys-red" },
  urgent: { label: "Urgent", cls: "bg-sys-orange/15 text-sys-orange", ring: "border-sys-orange" },
  routine: { label: "Routine", cls: "bg-well text-muted", ring: "border-line-strong" },
};
const STATUS: Record<string, string> = { pending: "To do", in_progress: "In progress", blocked: "Waiting on other work", done: "Done" };

/** Plain sentences for the reasons the server puts in payload.because; anything else is shown as it comes. */
const BECAUSE: Record<string, string> = {
  "pharmacy check": "Held until pharmacy has checked this order.",
  "pharmacy query": "Held while pharmacy waits for the prescriber's answer.",
  "safety check": "Held by a safety check on this order.",
  "order cancelled": "The order was cancelled, so this dose is not needed.",
};

const today = () => new Date().toLocaleDateString("en-CA"); // YYYY-MM-DD in the person's own time zone
function dueText(iso: string) {
  const d = new Date(iso);
  const day = d.toLocaleDateString("en-CA");
  const t = clock(iso);
  if (day === today()) return `Today ${t}`;
  const tmr = new Date(); tmr.setDate(tmr.getDate() + 1);
  if (day === tmr.toLocaleDateString("en-CA")) return `Tomorrow ${t}`;
  return `${d.toLocaleDateString(undefined, { day: "numeric", month: "short" })} ${t}`;
}
// <input type="datetime-local"> speaks local time without a zone.
const toLocalInput = (iso?: string) => {
  if (!iso) return "";
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};

interface ListDef { id: string; label: string; icon: string; color: string; hint: string; match: (t: Task) => boolean; count?: (open: Task[]) => number }

/** How a list of tasks with a due time is drawn. Three ways of reading the same list, not three lists:
 *  "Planned", "Planner" and "Calendar" sat side by side and nobody could tell them apart without opening all three. */
type SchedView = "list" | "day" | "month";
/** A saved or linked choice from before that split was collapsed lands on the list that replaced it. */
const MOVED: Record<string, string> = { planned: "scheduled", planner: "scheduled", calendar: "scheduled", urgent: "all", waiting: "all" };

export function TaskList() {
  const { tasks, role, user, persona, encounters, patient, reload, param, manifest } = useHeal();
  const me = user.username;
  const myDept = manifest?.department;
  const [over, setOver] = useState<Record<number, Task>>({});
  useEffect(() => setOver({}), [tasks]);
  const all = useMemo(() => tasks.map((t) => over[t.id] ?? t), [tasks, over]);

  const inMyDay = (t: Task) => t.payload?.my_day?.[me] === today() || (t.assigned_role === role && t.status === "in_progress");
  const starred = (t: Task) => !!t.payload?.starred_by?.includes(me);
  // Planner and Calendar show one scope at a time: this team's work (and what this person asked for), or everyone's.
  const ours = (t: Task) => t.assigned_role === role || t.payload?.requested_by === persona.name;
  const [scope, setScope] = useState<"ours" | "all">(() => (tasks.some((t) => t.status !== "done" && ours(t)) ? "ours" : "all"));
  const [day, setDay] = useState(() => startOfDay(new Date()));
  const [drag, setDrag] = useState<Schedule["drag"]>(null);
  const inScope = (t: Task) => scope === "all" || ours(t);
  const [view, setView] = useState<SchedView>(() => {
    const saved = typeof window !== "undefined" ? localStorage.getItem("heal.tasklist") : null;
    return saved === "calendar" ? "month" : saved === "planner" ? "day" : "list";
  });
  // Five entries, because the app already carries a twelve-item sidebar and a second rail of sixteen was a
  // second app bolted on. Urgent and Waiting went: every list sorts by priority and marks what is waiting.
  const smart: ListDef[] = [
    { id: "myday", label: "My Day", icon: "wb_sunny", color: "var(--c-orange)", hint: "What you plan to get through today. Jobs you have started are here too.", match: inMyDay },
    { id: "important", label: "Important", icon: "star", color: "var(--c-pink)", hint: "Tasks you starred. Only you see your stars.", match: starred },
    { id: "scheduled", label: "Scheduled", icon: "event", color: "var(--c-blue)",
      hint: "Tasks with a due time. Read them as a list, as one day by the hour, or as the month. Drag a task in the day or month view to change its time; everyone doing it sees the change.",
      match: (t) => inScope(t) && (view !== "list" || !!t.payload?.due_at), count: (open) => onDay(open, new Date()).length },
    { id: "team", label: "My team", icon: "group", color: "var(--c-teal)", hint: `Everything sent to ${ROLE_LABEL[role] ?? "your team"}.`, match: (t) => t.assigned_role === role },
    { id: "all", label: "All tasks", icon: "checklist", color: "var(--c-indigo)", hint: "Every task across the hospital.", match: () => true },
  ];
  const teams: ListDef[] = [...new Set(all.map((t) => t.department))].sort((a, b) => (DEPARTMENT_LABEL[a] ?? a).localeCompare(DEPARTMENT_LABEL[b] ?? b))
    .map((d) => ({ id: `dept:${d}`, label: DEPARTMENT_LABEL[d] ?? titleCase(d), icon: "list", color: "var(--c-gray)", hint: `Tasks for the ${DEPARTMENT_LABEL[d] ?? d} team.`, match: (t: Task) => t.department === d }));
  const lists = [...smart, ...teams];
  const openCount = (l: ListDef) => { const o = all.filter((t) => t.status !== "done" && l.match(t)); return l.count ? l.count(o) : o.length; };

  const deep = param && /^\d+$/.test(param) ? Number(param) : null;
  const [listId, setListId] = useState<string>(() => {
    const saved = typeof window !== "undefined" ? localStorage.getItem("heal.tasklist") : null;
    if (deep) return tasks.find((t) => t.id === deep)?.assigned_role === role ? "team" : "all";
    if (saved) return MOVED[saved] ?? saved;
    return tasks.some((t) => t.status !== "done" && inMyDay(t)) ? "myday" : tasks.some((t) => t.assigned_role === role) ? "team" : "all";
  });
  useEffect(() => { try { localStorage.setItem("heal.tasklist", listId); } catch {} }, [listId]);
  const list = lists.find((l) => l.id === listId) ?? smart.find((l) => l.id === "all")!;
  // The team lists are folded away: one rail of five, opened only by someone who wants another team's work.
  const [teamsOpen, setTeamsOpen] = useState(() => listId.startsWith("dept:"));

  const [sel, setSel] = useState<number | null>(deep);
  useEffect(() => { if (deep) setSel(deep); }, [deep]);
  const [q, setQ] = useState("");
  const [searching, setSearching] = useState(false);
  const [sort, setSort] = useState<"priority" | "due" | "newest">(listId === "scheduled" ? "due" : "priority");
  useEffect(() => { if (listId === "scheduled") setSort("due"); }, [listId]);
  const [showDone, setShowDone] = useState(false);
  const [suggest, setSuggest] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const who = (t: Task) => patient(encounters.find((e) => e.id === t.encounter_id)?.patient_id);
  // The gene and allergy record wins over the task's own neutral styling, and this is the screen the nurse works
  // from: a grey "Give Carbamazepine" row beside a record that says avoid carbamazepine is the row that gets given.
  const alerts = useGeneAlerts();
  const blockOf = (t: Task) => { const p = who(t); return p ? blockerFor(t, genesFor(alerts, p.id), p) : null; };
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const hits = (t: Task) => words.every((w) => `${t.title} ${who(t)?.full_name ?? ""} ${DEPARTMENT_LABEL[t.department] ?? t.department} ${t.payload?.details ?? ""} ${t.payload?.note ?? ""}`.toLowerCase().includes(w));
  const order = (a: Task, b: Task) => {
    const due = (t: Task) => (t.payload?.due_at ? +new Date(t.payload.due_at) : Infinity);
    if (sort === "due") return due(a) - due(b) || PRIO_RANK[prio(a)] - PRIO_RANK[prio(b)];
    if (sort === "newest") return b.id - a.id;
    return PRIO_RANK[prio(a)] - PRIO_RANK[prio(b)] || due(a) - due(b) || a.id - b.id;
  };
  const inList = all.filter((t) => list.match(t) && hits(t));
  const open = inList.filter((t) => t.status !== "done").sort(order);
  const done = inList.filter((t) => t.status === "done").sort((a, b) => +new Date(b.updated_at ?? 0) - +new Date(a.updated_at ?? 0));
  const current = all.find((t) => t.id === sel) ?? null;
  const suggestions = all.filter((t) => t.assigned_role === role && t.status !== "done" && !inMyDay(t)).sort(order).slice(0, 6);

  // The same rule the server applies (_can_edit): the team doing it, the person who asked, or an administrator.
  // A task with no work type on it belongs to its whole department, so a colleague there can move it too.
  const myTeam = (t: Task) => (t.assigned_role ? t.assigned_role === role : !!myDept && t.department === myDept);
  const canEdit = (t: Task) => role === "admin" || myTeam(t) || t.payload?.requested_by === persona.name;
  const canTick = (t: Task) => t.status !== "blocked" && !waitingForPharmacy(t) && canEdit(t);

  /** Show the change at once, then save it; the 15 s refresh (or this reload) brings back the server's copy. */
  async function edit(t: Task, body: Record<string, unknown>, local: Partial<Task> & { payload?: Task["payload"] }) {
    setErr(null);
    setOver((o) => ({ ...o, [t.id]: { ...t, ...local, payload: { ...t.payload, ...local.payload } } }));
    try { await patch(`/api/tasks/${t.id}`, body); await reload(); }
    catch (e) { setErr((e as Error).message); setOver((o) => { const n = { ...o }; delete n[t.id]; return n; }); }
  }
  const tick = (t: Task) => edit(t, { status: t.status === "done" ? "pending" : "done", role }, { status: t.status === "done" ? "pending" : "done", updated_at: new Date().toISOString() });
  const star = (t: Task) => {
    const on = !starred(t);
    edit(t, { starred: on }, { payload: { starred_by: on ? [...(t.payload?.starred_by ?? []), me] : (t.payload?.starred_by ?? []).filter((u) => u !== me) } });
  };
  const toggleDay = (t: Task) => {
    const on = t.payload?.my_day?.[me] !== today();
    const days = { ...(t.payload?.my_day ?? {}) };
    if (on) days[me] = today(); else delete days[me];
    edit(t, on ? { my_day: today() } : { clear_my_day: true }, { payload: { my_day: days } });
  };
  const act = { tick, star, toggleDay, edit, canTick, canEdit, starred, inMyDay, who, blockOf };

  const scheduled = listId === "scheduled";
  const timed = scheduled && view !== "list"; // the day and month grids replace the rows
  const schedule: Schedule = {
    tasks: inList, day, setDay, sel, pick: (id) => setSel(sel === id ? null : id), canMove: canEdit, name: (t) => who(t)?.full_name, drag, setDrag,
    move: (t, to) => { const iso = to.toISOString(); edit(t, { due_at: iso }, { payload: { ...t.payload, due_at: iso } }); },
  };
  const beside = view === "day" ? <Unscheduled {...schedule} /> : <DayAgenda {...schedule} openDay={() => setView("day")} />;

  /** True when the task was added. On a failure the typed title stays in the box, so nothing is lost. */
  async function add(title: string, extra: { priority: Prio; due?: string; role: string; encounter?: number }) {
    setErr(null);
    try {
      const t = await post<Task>("/api/tasks", {
        title, priority: extra.priority, assigned_role: extra.role, encounter_id: extra.encounter ?? null,
        due_at: extra.due ? new Date(extra.due).toISOString() : null,
        my_day: listId === "myday" ? today() : null, starred: listId === "important",
      });
      await reload();
      if (!list.match(t) && listId !== "myday" && listId !== "important") setListId(extra.role === role ? "team" : "all");
      return true;
    } catch (e) { setErr((e as Error).message); return false; }
  }

  // Three columns, list : task in the golden ratio (as grid-golden), once the page itself is wide enough (docked panels make it narrower than the window);
  // below that the open task slides over everything, portalled to <body> so no transformed parent clips it.
  const root = useRef<HTMLDivElement>(null);
  const [wide, setWide] = useState(true);
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWide(e.contentRect.width >= 1000));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useEffect(() => {
    if (wide || !current) return;
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setSel(null);
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [wide, current]);

  const progress = inList.length ? done.length / inList.length : 0;
  const dateLine = new Date().toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" });

  return (
    <div ref={root} className="@container">
      <div className={cx("grid items-start gap-5", wide ? "grid-cols-[200px_minmax(0,1.618fr)_minmax(18rem,1fr)]" : "@3xl:grid-cols-[208px_minmax(0,1fr)]")}>
        {/* ---------------------------------------------------------------- lists */}
        <nav aria-label="Lists" className="hidden @3xl:block sticky top-2">
          <p className="mb-2 flex items-center gap-1 px-2 text-caption font-semibold uppercase tracking-[0.06em] text-primary">Task list<Info term="Task list" /></p>
          <ul className="space-y-0.5">{smart.map((l) => <ListRow key={l.id} l={l} n={openCount(l)} on={l.id === listId} pick={() => { setListId(l.id); setSuggest(false); }} />)}</ul>
          {teams.length > 0 && <>
            <div className="mx-2 my-3 h-px bg-line" />
            {/* Another team's list is a rare errand, not daily work, so it is one line until someone opens it. */}
            <button onClick={() => setTeamsOpen(!teamsOpen)} aria-expanded={teamsOpen}
              className="fx-nav flex h-9 w-full items-center gap-2.5 rounded-[10px] px-2 text-left text-body text-ink-2 hover:bg-well">
              <Icon name="groups" size={19} className="text-faint" />
              <span className="min-w-0 flex-1 truncate">Teams</span>
              <Icon name={teamsOpen ? "expand_less" : "expand_more"} size={18} className="text-faint" />
            </button>
            {teamsOpen && <ul className="mt-0.5 space-y-0.5">{teams.map((l) => <ListRow key={l.id} l={l} n={openCount(l)} on={l.id === listId} pick={() => { setListId(l.id); setSuggest(false); }} />)}</ul>}
          </>}
        </nav>

        {/* ---------------------------------------------------------------- the list */}
        <section className="min-w-0">
          <div className="-mx-1 mb-4 flex gap-1.5 overflow-x-auto px-1 pb-1 @3xl:hidden">
            {lists.map((l) => (
              <button key={l.id} onClick={() => setListId(l.id)}
                className={cx("fx-toggle flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3 text-body font-semibold",
                  l.id === listId ? "bg-ink text-canvas" : "bg-surface text-ink-2 shadow-card")}>
                <Icon name={l.icon} size={16} fill={l.id === listId} className={l.id === listId ? "" : "opacity-70"} />{l.label}
                {openCount(l) > 0 && <span className="tnum opacity-60">{openCount(l)}</span>}
              </button>
            ))}
          </div>

          <header className={cx("mb-4 flex items-center gap-3", scheduled && "flex-wrap")}>
            <IconTile icon={list.icon} color={list.color} size={40} />
            <div className="min-w-0 flex-1">
              <h1 className="flex items-center gap-1.5 truncate text-heading font-bold tracking-[-0.02em] @xl:text-display @xl:leading-8">
                {list.label}<Info text={list.hint} label={`About ${list.label}`} />
              </h1>
              <p className="truncate text-body text-muted">
                {scheduled ? `${openCount(smart.find((l) => l.id === "scheduled")!)} due today · ${open.length} open` : listId === "myday" ? dateLine : `${open.length} open${done.length ? ` · ${done.length} done` : ""}`}
              </p>
            </div>
            {/* The day and the month are two ways of reading this list, so they sit inside it as a view switch.
                Both switches take a line of their own: beside the heading they squeezed the list's name to "Sc". */}
            {scheduled && (
              <div className="order-last flex w-full flex-wrap items-center gap-2">
                <Segmented value={view} onChange={setView} options={[{ id: "list", label: "List" }, { id: "day", label: "Day" }, { id: "month", label: "Month" }]} />
                <Segmented value={scope} onChange={setScope} options={[{ id: "ours", label: "My team" }, { id: "all", label: "Everyone" }]} />
              </div>
            )}
            {!scheduled && inList.length > 0 && <Ring value={progress} size={38} stroke={4} color={list.color}
              label={<span className="text-caption font-bold tnum text-ink">{Math.round(progress * 100)}%</span>} />}
            <div className="flex items-center gap-0.5">
              {listId === "myday" && <IconBtn icon="lightbulb" label="Suggestions from your team's list" on={suggest} onClick={() => setSuggest(!suggest)} />}
              <IconBtn icon="search" label="Find a task" on={searching} onClick={() => { setSearching(!searching); if (searching) setQ(""); }} />
              {!timed && <IconBtn icon="swap_vert" label={`Sorted by ${sort === "due" ? "due time" : sort}. Change`}
                onClick={() => setSort(sort === "priority" ? "due" : sort === "due" ? "newest" : "priority")} />}
            </div>
          </header>

          {searching && (
            <label className="mb-3 flex h-10 items-center gap-2 rounded-xl bg-surface px-3 shadow-card animate-rise">
              <Icon name="search" size={17} className="text-faint" />
              <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a task, patient or team"
                onKeyDown={(e) => e.key === "Escape" && (setSearching(false), setQ(""))}
                className="min-w-0 flex-1 bg-transparent text-body outline-none placeholder:text-faint" />
              <span className={cx("text-caption text-faint", timed && "hidden")}>Sorted by {sort === "due" ? "due time" : sort}</span>
            </label>
          )}

          {suggest && listId === "myday" && (
            <div className="mb-4 rounded-card bg-surface p-3 shadow-card animate-rise">
              <p className="mb-1.5 flex items-center gap-1.5 px-1 text-caption font-semibold text-ink-2"><Icon name="lightbulb" size={16} className="text-sys-orange" />Suggestions from {ROLE_LABEL[role] ?? "your team"}</p>
              {suggestions.length ? suggestions.map((t) => (
                <div key={t.id} className="flex items-center gap-2 rounded-lg px-1 py-1.5 hover:bg-canvas">
                  <span className={cx("h-2 w-2 shrink-0 rounded-full", prio(t) === "stat" ? "bg-sys-red" : prio(t) === "urgent" ? "bg-sys-orange" : "bg-line-strong")} />
                  <span className="min-w-0 flex-1 truncate text-body">{t.title}<span className="text-muted">{who(t) ? ` · ${who(t)!.full_name}` : ""}</span></span>
                  <button onClick={() => toggleDay(t)} aria-label={`Add ${t.title} to My Day`} className="fx-icon grid h-7 w-7 place-items-center rounded-full text-primary hover:bg-primary-soft"><Icon name="add" size={18} /></button>
                </div>
              )) : <p className="px-1 py-2 text-body text-muted">Your team's list is clear.</p>}
            </div>
          )}

          <QuickAdd role={role} onAdd={add} encounters={encounters} patientName={(id) => patient(id)?.full_name}
            suggestDue={timed && day >= startOfDay(new Date()) ? toLocalInput(nextFree(inList.filter(canEdit), day).toISOString()) : ""} />
          {err && <div className="mt-3"><ErrorNote error={err} /></div>}

          {timed && (
            <div className="mt-3 space-y-4">
              {view === "day" ? <Planner {...schedule} /> : <Calendar {...schedule} />}
              {!wide && beside}
            </div>
          )}

          {!timed && <ul className="mt-3 space-y-1.5">
            {open.map((t) => <Row key={t.id} t={t} sel={sel === t.id} pick={() => setSel(sel === t.id ? null : t.id)} act={act} showTeam={listId !== "team"} showDay={listId !== "myday"} />)}
          </ul>}

          {!timed && !open.length && !done.length && (
            <div className="mt-10 flex flex-col items-center text-center animate-rise">
              <IconTile icon={list.icon} color={list.color} size={52} />
              <p className="mt-3 text-title font-semibold">{q ? "Nothing matches" : listId === "myday" ? "Focus on your day" : "All clear"}</p>
              <p className="mt-1 max-w-xs text-body text-muted">
                {q ? "Try other words." : listId === "myday" ? "Add tasks you mean to finish today, or tap the bulb for suggestions from your team." : "Add a task above, or wait for other teams to send you one."}
              </p>
            </div>
          )}

          {!timed && done.length > 0 && (
            <div className="mt-5">
              <button onClick={() => setShowDone(!showDone)} className="fx-soft inline-flex h-8 items-center gap-1 rounded-lg bg-well px-2.5 text-body font-semibold text-ink-2">
                <Icon name={showDone ? "expand_more" : "chevron_right"} size={18} />Completed<span className="tnum text-faint">{done.length}</span>
              </button>
              {showDone && <ul className="mt-2 space-y-1.5">
                {done.map((t) => <Row key={t.id} t={t} sel={sel === t.id} pick={() => setSel(sel === t.id ? null : t.id)} act={act} showTeam={listId !== "team"} showDay={listId !== "myday"} />)}
              </ul>}
            </div>
          )}
        </section>

        {/* ---------------------------------------------------------------- details */}
        {wide && (current ? (
          <aside className="sticky top-2 max-h-[calc(100dvh-7rem)] overflow-y-auto pb-2 animate-rise">
            <Detail key={current.id} t={current} act={act} close={() => setSel(null)} wide={!timed} />
          </aside>
        ) : timed ? (
          <aside className="sticky top-2">{beside}</aside>
        ) : (
          <aside className="sticky top-2">
            <div className="grid h-56 place-items-center rounded-card border border-dashed border-line-strong text-center text-body text-muted">
              <div className="px-6"><Icon name="touch_app" size={28} className="text-faint" /><p className="mt-1">Pick a task to see its steps, note and who asked for it</p></div>
            </div>
          </aside>
        ))}
        {!wide && current && typeof document !== "undefined" && createPortal(
          <div className="fixed inset-0 z-[70]">
            <div className="absolute inset-0 bg-black/30 animate-rise" onClick={() => setSel(null)} />
            <aside role="dialog" aria-label={current.title} className="absolute inset-y-0 right-0 w-full max-w-[420px] overflow-y-auto bg-canvas p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-float animate-rise">
              <Detail key={current.id} t={current} act={act} close={() => setSel(null)} wide={false} />
            </aside>
          </div>, document.body)}
      </div>
    </div>
  );
}

type Act = {
  tick: (t: Task) => void; star: (t: Task) => void; toggleDay: (t: Task) => void;
  edit: (t: Task, body: Record<string, unknown>, local: Partial<Task>) => Promise<void>;
  canTick: (t: Task) => boolean; canEdit: (t: Task) => boolean; starred: (t: Task) => boolean; inMyDay: (t: Task) => boolean;
  who: (t: Task) => { id: number; full_name: string; mrn: string } | undefined;
  /** The gene or allergy rule that forbids the medicine this task names, or null. */
  blockOf: (t: Task) => Blocker | null;
};

function ListRow({ l, n, on, pick }: { l: ListDef; n: number; on: boolean; pick: () => void }) {
  return (
    <li>
      <button onClick={pick} aria-current={on || undefined}
        className={cx("fx-nav flex h-9 w-full items-center gap-2.5 rounded-[10px] px-2 text-left text-body",
          on ? "bg-surface font-semibold text-ink shadow-card" : "text-ink-2 hover:bg-well")}>
        <span className="grid" style={on ? { color: l.color } : undefined}><Icon name={l.icon} size={19} fill={on} /></span>
        <span className="min-w-0 flex-1 truncate">{l.label}</span>
        {n > 0 && <span className="tnum text-caption text-faint">{n}</span>}
      </button>
    </li>
  );
}

function IconBtn({ icon, label, onClick, on = false }: { icon: string; label: string; onClick: () => void; on?: boolean }) {
  return (
    <button onClick={onClick} aria-label={label} title={label} aria-pressed={on}
      className={cx("fx-icon grid h-9 w-9 place-items-center rounded-full", on ? "bg-primary-soft text-primary" : "text-muted hover:bg-well hover:text-ink")}>
      <Icon name={icon} size={20} />
    </button>
  );
}

/** The round tick: empty, filled when done, a lock while it waits on other work or on the pharmacy check. */
function Tick({ t, act, size = 22 }: { t: Task; act: Act; size?: number }) {
  const done = t.status === "done";
  const can = act.canTick(t);
  if (waitingForPharmacy(t)) return <span title={PHARMACY_WAIT} className="grid shrink-0 place-items-center rounded-full border-2 border-dashed border-t2-line text-t2" style={{ width: size, height: size }}><Icon name="hourglass_top" size={size * 0.55} /></span>;
  if (t.status === "blocked") return <span title="Waiting on other work" className="grid shrink-0 place-items-center rounded-full border-2 border-dashed border-line-strong text-faint" style={{ width: size, height: size }}><Icon name="lock" size={size * 0.55} /></span>;
  return (
    <button type="button" disabled={!can} onClick={(e) => { e.stopPropagation(); act.tick(t); }}
      aria-label={done ? `Mark ${t.title} as not done` : `Mark ${t.title} as done`}
      title={can ? undefined : `Only ${ROLE_LABEL[t.assigned_role ?? ""] ?? "the team doing it"} can tick this off`}
      className={cx("group/tick fx-toggle grid shrink-0 place-items-center rounded-full border-2 transition-colors disabled:cursor-not-allowed disabled:opacity-50",
        done ? "border-primary bg-primary text-on-primary" : cx(PRIO[prio(t)].ring, "text-primary hover:bg-primary-soft"))}
      style={{ width: size, height: size }}>
      {/* A ward tablet never hovers, so the tick is always drawn, faint, and firms up on hover or keyboard focus.
          Hidden until hover, it simply did not exist for the people doing the work. */}
      <Icon name="check" size={size * 0.68} className={done ? "" : "opacity-30 group-hover/tick:opacity-60 group-focus-visible/tick:opacity-60"} />
    </button>
  );
}

function Row({ t, sel, pick, act, showTeam, showDay }: { t: Task; sel: boolean; pick: () => void; act: Act; showTeam: boolean; showDay: boolean }) {
  const { role, go } = useHeal();
  const p = act.who(t);
  const bad = act.blockOf(t);
  const steps = t.payload?.steps ?? [];
  const pr = prio(t);
  const done = t.status === "done";
  const meta: React.ReactNode[] = [];
  if (showDay && act.inMyDay(t) && !done) meta.push(<span key="d" className="inline-flex items-center gap-0.5"><Icon name="wb_sunny" size={13} />My Day</span>);
  if (showTeam && t.assigned_role && t.assigned_role !== role) meta.push(<span key="r">{ROLE_LABEL[t.assigned_role] ?? t.assigned_role}</span>);
  if (p) meta.push(<span key="p" className="min-w-[4rem] truncate">{p.full_name}</span>);
  if (steps.length) meta.push(<span key="s" className="tnum">{steps.filter((s) => s.done).length} of {steps.length}</span>);
  if (t.payload?.due_at) meta.push(<span key="due" className={cx("inline-flex items-center gap-0.5", overdue(t) && "font-semibold text-critical")}><Icon name="event" size={13} />{dueText(t.payload.due_at)}</span>);
  if (t.status === "in_progress") meta.push(<span key="ip" className="inline-flex items-center gap-0.5 font-semibold text-ok"><Icon name="play_circle" size={13} fill />Started{t.updated_at ? ` ${duration(minutesSince(t.updated_at))} ago` : ""}</span>);
  if (waitingForPharmacy(t)) meta.push(<span key="ph" className="inline-flex items-center gap-0.5 font-semibold text-t2"><Icon name="hourglass_top" size={13} />Waiting for pharmacy</span>);
  else if (t.status === "blocked") meta.push(<span key="b" className="inline-flex items-center gap-0.5"><Icon name="lock" size={13} />Waiting</span>);
  if (t.payload?.note) meta.push(<Icon key="n" name="sticky_note_2" size={13} />);
  return (
    // A row naming a medicine the record forbids is drawn as the record's verdict, not as another grey to-do.
    <li className={cx("overflow-hidden rounded-[14px] shadow-card",
      bad ? (bad.blocked ? "border border-critical-line bg-critical-bg" : "border border-t2-line bg-t2-bg") : "bg-surface",
      sel && "ring-2 ring-primary/35")}>
      <div role="button" tabIndex={0} onClick={pick}
        onKeyDown={(e) => { if (e.target !== e.currentTarget) return; if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pick(); } }}
        className={cx("group flex min-h-[52px] cursor-pointer items-center gap-3 px-3.5 py-2 transition-colors", !bad && "hover:bg-elevated")}>
        {bad?.blocked ? <Icon name="block" size={22} fill className="shrink-0 text-critical" /> : <Tick t={t} act={act} />}
        <span className="min-w-0 flex-1">
          {bad && <span className={cx("block text-caption font-bold uppercase tracking-[0.06em]", bad.blocked ? "text-critical" : "text-t2")}>{bad.word}</span>}
          <span className={cx("block truncate text-body leading-5", done ? "text-muted line-through decoration-faint" : "text-ink")}>{t.title}</span>
          {meta.length > 0 && (
            <span className="flex min-w-0 items-center gap-x-1.5 overflow-hidden whitespace-nowrap text-caption leading-4 text-muted">
              {meta.map((m, i) => <Fragment key={i}>{i > 0 && <span className="text-faint">·</span>}<span className={cx("inline-flex", i === 0 ? "min-w-0" : "shrink-0", (m as React.ReactElement)?.key === "p" && "min-w-0 shrink")}>{m}</span></Fragment>)}
            </span>
          )}
        </span>
        {pr !== "routine" && !done && <span className={cx("shrink-0 rounded-full px-2 py-0.5 text-caption font-semibold", PRIO[pr].cls)}>{PRIO[pr].label}</span>}
        <button type="button" onClick={(e) => { e.stopPropagation(); act.star(t); }} aria-label={act.starred(t) ? "Remove from Important" : "Mark as important"}
          className={cx("fx-icon grid h-8 w-8 shrink-0 place-items-center rounded-full", act.starred(t) ? "text-sys-pink" : "text-faint opacity-60 hover:text-ink group-hover:opacity-100")}>
          <Icon name="star" size={19} fill={act.starred(t)} />
        </button>
      </div>
      {bad && (
        // The rule that forbids it, in words, with a way through to the check itself.
        <p className={cx("flex flex-wrap items-center gap-x-2 gap-y-1 border-t px-3.5 py-1.5 text-caption",
          bad.blocked ? "border-critical-line" : "border-t2-line")}>
          <span className="min-w-0 text-ink-2">{bad.rule}</span>
          {p && <button type="button" onClick={(e) => { e.stopPropagation(); openOnClinical(p.id); go("patient", p.id); }}
            className="font-semibold text-primary hover:underline">{bad.link}</button>}
        </p>
      )}
    </li>
  );
}

function QuickAdd({ role, onAdd, encounters, patientName, suggestDue = "" }: {
  role: string; onAdd: (title: string, extra: { priority: Prio; due?: string; role: string; encounter?: number }) => Promise<boolean>;
  encounters: { id: number; patient_id: number; status: string }[]; patientName: (id: number) => string | undefined;
  /** Planner and Calendar offer the next free time on the day being looked at (datetime-local text). */
  suggestDue?: string;
}) {
  const [title, setTitle] = useState("");
  const [focus, setFocus] = useState(false);
  const [priority, setPriority] = useState<Prio>("routine");
  const [picked, setDue] = useState<string | null>(null);
  const due = picked ?? suggestDue; // the suggestion moves on by itself until the person picks or clears a time
  const [team, setTeam] = useState(role);
  const [enc, setEnc] = useState<number | "">("");
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLFormElement>(null);
  const roles = Object.entries(ROLE_LABEL).filter(([r]) => r !== role && r !== "admin").sort((a, b) => a[1].localeCompare(b[1]));
  const visits = encounters.filter((e) => e.status !== "discharged").map((e) => ({ id: e.id, name: patientName(e.patient_id) })).filter((v) => v.name);
  const expanded = focus || !!title;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim() || busy) return;
    setBusy(true);
    const ok = await onAdd(title.trim(), { priority, due: due || undefined, role: team, encounter: enc === "" ? undefined : enc });
    setBusy(false);
    if (!ok) return; // the error is shown below the bar; keep what was typed so it can be sent again
    setTitle(""); setPriority("routine"); setDue(null); setEnc("");
  }
  const chip = "h-7 rounded-full border border-line bg-canvas px-2.5 text-caption text-ink-2 outline-none focus:border-primary";
  return (
    <form ref={box} onSubmit={submit} onFocus={() => setFocus(true)}
      onBlur={(e) => { if (!box.current?.contains(e.relatedTarget as Node)) setTimeout(() => setFocus(false), 180); }} // after the click lands, so rows don't jump under it
      className={cx("rounded-[14px] bg-surface shadow-card transition-shadow", expanded && "ring-2 ring-primary/20")}>
      <label className="flex h-[52px] items-center gap-3 px-3.5">
        <span className={cx("grid h-[22px] w-[22px] shrink-0 place-items-center rounded-full", expanded ? "border-2 border-line-strong" : "text-primary")}>
          {!expanded && <Icon name="add" size={22} />}
        </span>
        <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Add a task" maxLength={200}
          className="min-w-0 flex-1 bg-transparent text-body text-ink outline-none placeholder:text-primary" />
        {title && <Button type="submit" size="sm" variant="primary" disabled={busy}>Add</Button>}
      </label>
      {expanded && (
        <div className="flex flex-wrap items-center gap-1.5 border-t border-line px-3.5 py-2">
          <div className="inline-flex rounded-full bg-well p-0.5" role="radiogroup" aria-label="Priority">
            {(["routine", "urgent", "stat"] as Prio[]).map((p) => (
              <button key={p} type="button" role="radio" aria-checked={priority === p} onClick={() => setPriority(p)}
                className={cx("h-6 rounded-full px-2.5 text-caption font-semibold", priority === p ? cx("shadow-[0_1px_3px_rgb(0_0_0/0.12)]", p === "routine" ? "bg-seg text-ink" : PRIO[p].cls) : "text-muted")}>{PRIO[p].label}</button>
            ))}
          </div>
          <label className="inline-flex items-center gap-1 text-muted"><Icon name="event" size={16} />
            <input type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} aria-label="Due" className={chip} />
          </label>
          <select value={team} onChange={(e) => setTeam(e.target.value)} aria-label="For team" className={chip}>
            <option value={role}>For my team</option>
            {roles.map(([r, l]) => <option key={r} value={r}>For {l}</option>)}
          </select>
          {visits.length > 0 && (
            <select value={enc} onChange={(e) => setEnc(e.target.value ? Number(e.target.value) : "")} aria-label="Patient" className={chip}>
              <option value="">No patient</option>
              {visits.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
            </select>
          )}
        </div>
      )}
    </form>
  );
}

function Detail({ t, act, close, wide }: { t: Task; act: Act; close: () => void; wide: boolean }) {
  const { encounters, bed, go, role } = useHeal();
  const bad = act.blockOf(t);
  const editable = act.canEdit(t);
  const enc = encounters.find((e) => e.id === t.encounter_id);
  const p = act.who(t);
  const b = bed(enc?.bed_id);
  const [title, setTitle] = useState(t.title);
  const [step, setStep] = useState("");
  const [fulfil, setFulfil] = useState(false);
  const waiting = waitingForPharmacy(t);
  // Set by the backend on an "Answer pharmacy query" task (PLAN item 5); absent on older tasks.
  const queryApprovalId = (t.payload as { query_approval_id?: number } | undefined)?.query_approval_id ?? null;
  // A Give task closed because the order was cancelled: closed as not needed, never as given.
  const notNeeded = !!(t.payload as { not_needed?: boolean } | undefined)?.not_needed;
  const steps = t.payload?.steps ?? [];
  const setSteps = (next: TaskStep[]) => act.edit(t, { steps: next }, { payload: { ...t.payload, steps: next } });
  const pr = prio(t);
  const mine = t.assigned_role === role;
  const row = "flex min-h-[48px] w-full items-center gap-3 px-3.5 text-left text-body";

  return (
    <div className="space-y-2.5">
      <div className={cx("flex items-center justify-between", wide && "hidden")}>
        <p className="text-caption font-semibold uppercase tracking-[0.06em] text-faint">Task</p>
        <button onClick={close} aria-label="Close" className="fx-icon grid h-8 w-8 place-items-center rounded-full text-muted hover:bg-well"><Icon name="close" size={20} /></button>
      </div>

      {/* The record's verdict comes before the task's own words: it decides whether this is done at all. */}
      {bad && (
        <div className={cx("rounded-card border px-3.5 py-3 shadow-card", bad.blocked ? "border-critical-line bg-critical-bg" : "border-t2-line bg-t2-bg")}>
          <p className={cx("flex items-center gap-1.5 text-body font-bold uppercase tracking-[0.06em]", bad.blocked ? "text-critical" : "text-t2")}>
            <Icon name={bad.blocked ? "block" : "warning"} size={17} fill={bad.blocked} />{bad.word}
          </p>
          <p className="mt-1 text-body text-ink-2">{bad.rule}</p>
          {p && <button type="button" onClick={() => { openOnClinical(p.id); go("patient", p.id); }}
            className="mt-1 text-body font-semibold text-primary hover:underline">{bad.link}</button>}
        </div>
      )}

      {/* title + steps */}
      <div className="rounded-card bg-surface shadow-card">
        <div className="flex items-start gap-3 px-3.5 pt-3.5 pb-2">
          <span className="mt-1"><Tick t={t} act={act} /></span>
          {editable ? (
            <textarea value={title} onChange={(e) => setTitle(e.target.value)} rows={2} maxLength={200}
              onBlur={() => title.trim() && title.trim() !== t.title && act.edit(t, { title: title.trim() }, { title: title.trim() })}
              className={cx("min-w-0 flex-1 resize-none bg-transparent text-heading font-semibold leading-6 outline-none", t.status === "done" && "text-muted line-through")} />
          ) : <p className={cx("min-w-0 flex-1 text-heading font-semibold leading-6", t.status === "done" && "text-muted line-through")}>{t.title}</p>}
          <button onClick={() => act.star(t)} aria-label={act.starred(t) ? "Remove from Important" : "Mark as important"}
            className={cx("fx-icon grid h-8 w-8 shrink-0 place-items-center rounded-full", act.starred(t) ? "text-sys-pink" : "text-faint hover:text-ink")}>
            <Icon name="star" size={20} fill={act.starred(t)} />
          </button>
        </div>
        <ul className="px-3.5">
          {steps.map((s, i) => (
            <li key={i} className="group/step flex items-center gap-3 border-t border-line/70 py-2">
              <button disabled={!editable} onClick={() => setSteps(steps.map((x, j) => (j === i ? { ...x, done: !x.done } : x)))}
                aria-label={s.done ? `Untick ${s.text}` : `Tick ${s.text}`}
                className={cx("grid h-[18px] w-[18px] shrink-0 place-items-center rounded-full border-[1.5px]", s.done ? "border-primary bg-primary text-on-primary" : "border-line-strong")}>
                {s.done && <Icon name="check" size={13} />}
              </button>
              <span className={cx("min-w-0 flex-1 text-body", s.done && "text-muted line-through")}>{s.text}</span>
              {/* Always visible, faint: on a ward tablet there is no hover state to reveal it. */}
              {editable && <button onClick={() => setSteps(steps.filter((_, j) => j !== i))} aria-label={`Remove step ${s.text}`}
                className="text-faint opacity-55 hover:text-critical hover:opacity-100 group-hover/step:opacity-100 focus:opacity-100"><Icon name="close" size={16} /></button>}
            </li>
          ))}
        </ul>
        {editable ? (
          <form onSubmit={(e) => { e.preventDefault(); if (step.trim()) { setSteps([...steps, { text: step.trim(), done: false }]); setStep(""); } }}
            className="flex items-center gap-3 border-t border-line/70 px-3.5 py-2.5">
            <Icon name="add" size={18} className="text-primary" />
            <input value={step} onChange={(e) => setStep(e.target.value)} maxLength={200} placeholder={steps.length ? "Next step" : "Add step"}
              className="min-w-0 flex-1 bg-transparent text-body outline-none placeholder:text-primary" />
          </form>
        ) : <div className="h-2" />}
      </div>

      {/* my day / due / priority */}
      <div className="divide-y divide-line/70 overflow-hidden rounded-card bg-surface shadow-card">
        <button onClick={() => act.toggleDay(t)} className={cx(row, "fx-soft hover:bg-canvas", act.inMyDay(t) && "text-primary")}>
          <Icon name="wb_sunny" size={19} fill={act.inMyDay(t)} />
          <span className="flex-1">{act.inMyDay(t) ? "Added to My Day" : "Add to My Day"}</span>
        </button>
        <div className={row}>
          <Icon name="event" size={19} className={overdue(t) ? "text-critical" : "text-muted"} />
          <span className={cx("flex-1", overdue(t) && "font-semibold text-critical")}>{t.payload?.due_at ? (overdue(t) ? "Overdue" : "Due") : "Due time"}</span>
          {editable ? <>
            <DueInput t={t} act={act} />
            {t.payload?.due_at && <button type="button" onClick={() => act.edit(t, { clear_due: true }, { payload: { ...t.payload, due_at: undefined } })} aria-label="Remove due time" className="text-faint hover:text-ink"><Icon name="close" size={16} /></button>}
          </> : <span className="text-body text-muted">{t.payload?.due_at ? dueText(t.payload.due_at) : "–"}</span>}
        </div>
        <div className={row}>
          <Icon name="flag" size={19} className="text-muted" />
          <span className="flex-1">Priority</span>
          <div className="inline-flex rounded-full bg-well p-0.5">
            {(["routine", "urgent", "stat"] as Prio[]).map((x) => (
              <button key={x} disabled={!editable} onClick={() => x !== pr && act.edit(t, { priority: x }, { payload: { ...t.payload, priority: x } })} aria-pressed={pr === x}
                className={cx("h-6 rounded-full px-2.5 text-caption font-semibold disabled:cursor-default", pr === x ? cx("shadow-[0_1px_3px_rgb(0_0_0/0.12)]", x === "routine" ? "bg-seg text-ink" : PRIO[x].cls) : "text-muted")}>{PRIO[x].label}</button>
            ))}
          </div>
        </div>
      </div>

      {/* who and where */}
      <div className="rounded-card bg-surface px-3.5 py-3 shadow-card">
        <dl className="grid grid-cols-[76px_1fr] gap-x-3 gap-y-1.5 text-body">
          <dt className="text-muted">Status</dt><dd>{STATUS[t.status] ?? t.status}</dd>
          <dt className="text-muted">For</dt><dd>{t.assigned_role ? ROLE_LABEL[t.assigned_role] ?? t.assigned_role : (t.assigned_agent ? "Olive" : "–")}</dd>
          <dt className="text-muted">Patient</dt><dd className="min-w-0">{p ? <button onClick={() => go("patient", p.id)} className="truncate font-medium text-primary hover:underline">{p.full_name} ({p.mrn})</button> : "–"}</dd>
          <dt className="text-muted">Where</dt><dd>{b ? `${b.ward} ${b.label}` : enc ? DEPARTMENT_LABEL[enc.department] ?? enc.department : "–"}</dd>
        </dl>
        {t.payload?.because && <p className="mt-2 flex items-start gap-1.5 text-caption text-muted"><Icon name="bolt" size={14} className="mt-px" />{BECAUSE[t.payload.because] ?? `Raised by HEAL because of a ${t.payload.because}.`}</p>}
        {/* The green line is the pharmacist's own flag, never "this task is closed": a dose recorded as not given,
            one given on the urgent exception and a cancelled order all close without a pharmacy check. */}
        {t.payload?.approval_id && (pharmacyVerified(t) ? (
          <p className="mt-2 flex items-start gap-1.5 text-caption text-ok">
            <Icon name="verified" size={14} className="mt-px" />
            Pharmacy verified. Supply from {t.payload.supply_from ?? "pharmacy"}.
          </p>
        ) : waiting ? (
          <div className="mt-2.5 rounded-[10px] border border-t2-line bg-t2-bg px-2.5 py-2 text-caption text-t2">
            <p className="flex items-start gap-1.5 font-semibold"><Icon name="hourglass_top" size={14} className="mt-px" />{PHARMACY_WAIT}</p>
            <p className="mt-0.5 text-ink-2">You can give it once they verify it. Recording it as not given is always open to you.</p>
          </div>
        ) : null)}
        {/* A dose is recorded only by the nurses it was sent to, which is the rule the server enforces; everything
            else follows the ordinary edit rule. A blocked Give task still opens, so "not given" is always on offer. */}
        {/* Recording the dose is the nurse's job on this task, so it wears the primary weight and a short label.
            The three outcomes are not a button label: they are the first question inside, where one is chosen. */}
        {(t.payload?.approval_id ? mine : editable) && t.status !== "done" && !notNeeded
          && (t.status !== "blocked" || !!t.payload?.approval_id) && (
          <Button size="sm" variant={t.payload?.approval_id && !t.payload?.fulfil ? "primary" : "secondary"}
            icon={t.payload?.approval_id ? "medication" : "edit_calendar"} className="mt-3 w-full" onClick={() => setFulfil(true)}>
            {t.payload?.approval_id ? (t.payload?.fulfil ? "Change the dose record" : "Record this dose")
              : t.payload?.fulfil ? "Change what was arranged" : "Arrange it: pick time, place, bed and services"}
          </Button>
        )}
        {queryApprovalId != null && <PharmacyQuery approvalId={queryApprovalId} />}
        {t.depends_on.length > 0 && (
          <p className="mt-2.5 flex items-start gap-1.5 rounded-[10px] bg-well px-2.5 py-2 text-caption text-ink-2"><Icon name="link" size={14} className="mt-px" />
            {t.status === "blocked" ? "Unlocks when these are done" : "Was waiting on"}: {t.depends_on.length} earlier {t.depends_on.length === 1 ? "task" : "tasks"}</p>
        )}
        {/* On a dose, starting is bookkeeping and recording is the clinical act, so Start drops to a plain button. */}
        {mine && t.status === "pending" && !waiting && <Button size="sm" variant={t.payload?.approval_id ? "secondary" : "primary"} icon="play_arrow" className="mt-3 w-full" onClick={() => act.edit(t, { status: "in_progress", role }, { status: "in_progress", updated_at: new Date().toISOString() })}>Start now</Button>}
      </div>

      {t.payload?.fulfil && Object.keys(t.payload.fulfil).length > 0 && <Arranged t={t} />}
      {fulfil && <FulfilSheet t={t} onClose={() => setFulfil(false)} />}

      {/* note */}
      <div className="rounded-card bg-surface shadow-card">
        {t.payload?.details && (
          <div className="border-b border-line/70 px-3.5 py-3">
            <p className="text-caption font-semibold uppercase tracking-[0.06em] text-faint">Request</p>
            <p className="mt-0.5 whitespace-pre-wrap text-body text-ink-2">{t.payload.details}</p>
          </div>
        )}
        <TaskNote t={t} editable={editable} save={(note) => act.edit(t, { note }, { payload: { ...t.payload, note } })} />
      </div>

      <p className="flex items-center justify-center gap-2 px-2 pt-1 text-center text-caption text-muted">
        {t.payload?.requested_by ? `Asked by ${t.payload.requested_by}` : t.assigned_agent ? "From Olive" : "Added"}
        {t.created_at && ` · ${clock(t.created_at)}, ${ago(t.created_at)}`}
      </p>
    </div>
  );
}

/** The due time, saved once the box is left: a date typed digit by digit is one change, not six requests
 *  racing each other. Until it is touched it follows the server. */
function DueInput({ t, act }: { t: Task; act: Act }) {
  const server = toLocalInput(t.payload?.due_at);
  const [v, setV] = useState<string | null>(null);
  return (
    <input type="datetime-local" value={v ?? server} aria-label="Due time"
      onChange={(e) => setV(e.target.value)}
      onBlur={() => {
        if (v === null || v === server || !v) { setV(null); return; }
        const iso = new Date(v).toISOString();
        act.edit(t, { due_at: iso }, { payload: { ...t.payload, due_at: iso } });
        setV(null);
      }}
      className="h-7 rounded-full border border-line bg-canvas px-2.5 text-caption text-ink-2 outline-none focus:border-primary" />
  );
}

/** The shared note on a task. Only what this person actually typed is ever saved, so clicking in and out of the
 *  box cannot blank a colleague's note. While nothing has been typed the box follows the server. If a colleague
 *  saves a different note mid-typing, theirs is shown too, never quietly replaced. */
function TaskNote({ t, editable, save }: { t: Task; editable: boolean; save: (note: string) => Promise<void> }) {
  const server = t.payload?.note ?? "";
  const [draft, setDraft] = useState<string | null>(null); // null until the user types
  const base = useRef(server); // what was in the box when typing started
  const value = draft ?? server;
  const theirs = draft !== null && server !== base.current && server !== draft ? server : null;
  return (
    <>
      <textarea value={value} disabled={!editable} rows={3} maxLength={4000}
        onChange={(e) => { if (draft === null) base.current = server; setDraft(e.target.value); }}
        onBlur={async () => { if (draft === null || draft === server) { setDraft(null); return; } await save(draft); setDraft(null); }}
        placeholder={editable ? "Add note" : "No note"} className="block w-full resize-none rounded-card bg-transparent px-3.5 py-3 text-body outline-none placeholder:text-faint" />
      {theirs !== null && (
        <div className="border-t border-line/70 px-3.5 py-2.5 text-caption">
          <p className="font-semibold text-t2">A colleague changed this note while you were typing.</p>
          <p className="mt-0.5 whitespace-pre-wrap text-ink-2">{theirs || "(they cleared it)"}</p>
          <button type="button" onClick={() => setDraft(null)} className="mt-1 font-semibold text-primary hover:underline">Use theirs instead</button>
        </div>
      )}
    </>
  );
}

/** Pharmacy asked the prescriber a question about an approved order. The task is only closed by answering it:
 *  keep the order (it goes back to pharmacy to verify) or cancel it (the dose is closed as not needed). */
function PharmacyQuery({ approvalId }: { approvalId: number }) {
  const { approvals, reload } = useHeal();
  const a = approvals.find((x) => x.id === approvalId);
  const q = a?.payload?.query as { reasons?: string[]; note?: string | null; by?: string; at?: string } | undefined;
  const replied = a?.payload?.query_reply as { by?: string; at?: string; note?: string } | undefined;
  const cancelled = a?.payload?.cancelled as { by?: string; at?: string; note?: string } | undefined;
  const [action, setAction] = useState<"keep" | "cancel" | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  if (!a) return null;
  const answered = replied ?? cancelled;

  async function send() {
    setBusy(true); setErr(null);
    try {
      await post(`/api/approvals/${approvalId}/answer-query`, { action, note: note.trim() });
      await reload();
      toast(action === "cancel" ? "Order cancelled. Pharmacy has been told." : "Pharmacy has your answer. The order is back in their queue.", "ok");
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }

  return (
    <div className="mt-3 rounded-[12px] border border-line p-3">
      <p className="flex items-center gap-1.5 text-body font-semibold"><Icon name="help" size={16} className="text-primary" />Pharmacy asked about {String(a.payload?.drug ?? "this order")}</p>
      {q && (
        <p className="mt-1 text-body text-ink-2">
          {(q.reasons ?? []).join(", ")}{q.note ? `. ${q.note}` : ""}
          <span className="block text-caption text-muted">{q.by ? `Asked by ${q.by}` : "Asked by pharmacy"}{q.at ? `, ${ago(q.at)}` : ""}</span>
        </p>
      )}
      {answered ? (
        <p className="mt-2 text-body text-ink-2">
          <span className="font-semibold">{cancelled ? "Order cancelled" : "Answered, order kept"}</span>
          {answered.by ? ` by ${answered.by}` : ""}{answered.at ? `, ${ago(answered.at)}` : ""}{answered.note ? `: ${answered.note}` : ""}
        </p>
      ) : (
        <div className="mt-2.5 space-y-2">
          <div className="flex flex-wrap gap-1.5">
            <button type="button" onClick={() => setAction(action === "keep" ? null : "keep")} aria-pressed={action === "keep"}
              className={cx("fx-toggle rounded-[10px] border px-3 py-1.5 text-body font-semibold", action === "keep" ? "border-primary bg-primary/12 text-ink" : "border-line hover:border-line-strong")}>Keep the order and reply</button>
            <button type="button" onClick={() => setAction(action === "cancel" ? null : "cancel")} aria-pressed={action === "cancel"}
              className={cx("fx-toggle rounded-[10px] border px-3 py-1.5 text-body font-semibold", action === "cancel" ? "border-critical-line bg-critical-bg text-critical" : "border-line hover:border-line-strong")}>Cancel this order</button>
          </div>
          {action && (
            <>
              <p className="text-caption text-muted">{action === "cancel"
                ? "The dose is closed as not needed, never as given, and pharmacy is told. Prescribe again from the patient's Clinical tab."
                : "Pharmacy gets your answer and the order goes back into their queue to verify."}</p>
              <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} maxLength={500}
                placeholder="Tell pharmacy why, in a sentence" className={cx(inputCls, "h-auto py-2 text-body")} />
              {err && <ErrorNote error={err} />}
              <Button size="sm" variant={action === "cancel" ? "secondary" : "primary"} icon={action === "cancel" ? "cancel" : "send"}
                disabled={busy || !note.trim()} onClick={send}>
                {busy ? "Sending…" : action === "cancel" ? "Cancel the order" : "Send the answer"}
              </Button>
            </>
          )}
        </div>
      )}
    </div>
  );
}

/** What the receiving team arranged, in a few lines. */
function Arranged({ t }: { t: Task }) {
  const { data } = useApi<FulfilForm>(`/api/tasks/${t.id}/fulfil?v=${t.payload?.fulfilled_at ?? ""}`);
  const lines = data ? answerLines(data.fields, t.payload?.fulfil) : [];
  if (!lines.length) return null;
  return (
    <div className="rounded-card bg-surface px-3.5 py-3 shadow-card">
      <p className="mb-1.5 flex items-center gap-1.5 text-caption font-semibold uppercase tracking-[0.06em] text-faint"><Icon name="event_available" size={15} />Arranged</p>
      <dl className="grid grid-cols-[110px_1fr] gap-x-3 gap-y-1 text-body">
        {lines.map(([k, v]) => <Fragment key={k}><dt className="text-muted">{k}</dt><dd className="min-w-0 break-words">{v}</dd></Fragment>)}
      </dl>
      {t.payload?.fulfilled_by && <p className="mt-2 text-caption text-faint">By {t.payload.fulfilled_by}{t.payload.fulfilled_at ? `, ${ago(t.payload.fulfilled_at)}` : ""}</p>}
    </div>
  );
}

/** The receiving team's choices: when, where, who, which bed, and the patient's room, meals and care. Everything
 *  the asker or the system filled in is only a starting point; every option is open. */
function FulfilSheet({ t, onClose }: { t: Task; onClose: () => void }) {
  const { reload, encounters, persona } = useHeal();
  const { data, error } = useApi<FulfilForm>(`/api/tasks/${t.id}/fulfil`);
  const enc = encounters.find((e) => e.id === t.encounter_id);
  const [answers, setAnswers] = useState<Answers | null>(null);
  const [stay, setStay] = useState<Answers | null>(null);
  const [bed, setBed] = useState<number | null>(null);
  const [showStay, setShowStay] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    if (!data || answers) return;
    setAnswers({ ...(data.answers ?? {}) } as Answers);
    setStay({ ...(data.stay ?? {}) } as Answers);
    setBed(data.bed_for_later ? ((data.stay?.reserved_bed_id as number | undefined) ?? null) : null);
  }, [data, answers]);
  const transfer = t.payload?.from_tool === "beds.transfer_request";
  const isDose = !!t.payload?.approval_id;
  // A dose pharmacy has not checked. "Not given" is always open; anything else needs a written emergency reason.
  const waiting = waitingForPharmacy(t);
  const outcomeField = data?.fields.find((f) => f.label === "Outcome");
  const outcome = outcomeField ? String((answers?.[outcomeField.name] as string | undefined) ?? "") : "";
  const giving = waiting && outcome !== "" && outcome !== "Not given";
  const [urgent, setUrgent] = useState("");
  const blockedByPharmacy = giving && urgent.trim().length < 5;
  // What happened to the dose is the first question asked, wherever the server lists it: time, site and reason
  // all follow from the answer, and a nurse should not scroll past them to say what they did.
  const fields = useMemo(() => {
    const f = data?.fields ?? [];
    const i = f.findIndex((x) => x.label === "Outcome" && !x.when);
    return i > 0 ? [f[i], ...f.filter((_, j) => j !== i)] : f;
  }, [data]);
  // Nothing to record without it, so the commit waits for it.
  const needsOutcome = isDose && !!outcomeField && !outcome;

  async function save(done: boolean) {
    if (!data || blockedByPharmacy || needsOutcome) return;
    setBusy(true); setErr(null);
    const body: Record<string, unknown> = { answers, done };
    if (giving) body.urgent_reason = urgent.trim();
    if (showStay && stay) body.stay = stay;
    if (bed && data.bed) body[data.bed_for_later ? "reserve_bed_id" : "bed_id"] = bed;
    try {
      const r = await post<{ task: Task; did: string[] }>(`/api/tasks/${t.id}/fulfil`, body);
      await reload();
      toastDid(r.did);
      onClose();
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }
  return (
    <Sheet open onClose={onClose} width={620} title={t.title}
      subtitle={t.payload?.approval_id ? "Record what happened. A dose not given goes back to the prescriber." : "Pick what you are arranging. Nothing is fixed: change any of it."}>
      {error && <ErrorNote error={error} />}
      {!data || !answers ? <p className="py-8 text-center text-muted">Loading…</p> : (
        <div className="space-y-6">
          {waiting && (
            <div className="rounded-[12px] border border-t2-line bg-t2-bg px-3 py-2.5 text-body">
              <p className="flex items-start gap-1.5 font-semibold text-t2"><Icon name="hourglass_top" size={15} className="mt-px" />{PHARMACY_WAIT}</p>
              <p className="mt-0.5 text-ink-2">Record it as not given at any time. To give it before pharmacy has checked it, write why below.</p>
            </div>
          )}
          <ChoiceForm fields={fields} answers={answers} onChange={setAnswers} />
          {giving && (
            <div className="rounded-[12px] border border-critical-line bg-critical-bg/60 p-3">
              <p className="text-body font-semibold text-critical">Giving this dose before the pharmacy check</p>
              <p className="mt-0.5 text-caption text-ink-2">Your name, the reason and the time go in the record, and pharmacy is told at once.</p>
              <textarea value={urgent} onChange={(e) => setUrgent(e.target.value)} rows={2} maxLength={400}
                placeholder="Why this cannot wait for the pharmacy check" className={cx(inputCls, "mt-2 h-auto py-2 text-body")} />
              {blockedByPharmacy && <p className="mt-1 text-caption text-muted">Write at least a few words.</p>}
            </div>
          )}
          {data.bed && enc && (
            <div className="rounded-[14px] border border-line p-3">
              <BedPicker value={bed} onChange={setBed} patientId={enc.patient_id}
                label={data.bed_for_later ? "Bed to hold for afterwards" : transfer ? "Move the patient to" : "Move the patient to (optional)"} />
            </div>
          )}
          {data.stay_fields.length > 0 && stay && (
            <div className="rounded-[14px] border border-line">
              <button type="button" onClick={() => setShowStay(!showStay)} aria-expanded={showStay}
                className="flex w-full items-center gap-2 px-3.5 py-3 text-left text-body font-semibold">
                <Icon name="room_service" size={18} className="text-primary" />
                <span className="flex-1">Room class, meals, special care and extras</span>
                <Icon name={showStay ? "expand_less" : "expand_more"} size={20} className="text-faint" />
              </button>
              {showStay && <div className="border-t border-line p-3.5"><ChoiceForm fields={data.stay_fields} answers={stay} onChange={setStay} /></div>}
            </div>
          )}
          {err && <ErrorNote error={err} />}
          {/* One commit, not three. A nurse recording a drug that went into a person should not have to choose
              between two kinds of saving: recording the dose is finishing it, so the one button does both.
              Arranging is different work and can take several passes, so there it saves and the task is ticked
              off when the job itself is done. */}
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="ghost" onClick={onClose}>Cancel</Button>
            <Button variant="primary" disabled={busy || blockedByPharmacy || needsOutcome}
              icon={isDose ? "medication" : "save"} onClick={() => save(isDose)}>
              {busy ? "Saving…" : !isDose ? "Save" : outcome === "Not given" ? "Record it as not given" : "Record the dose"}
            </Button>
          </div>
          {isDose
            ? <p className="text-center text-caption text-faint">
                {needsOutcome ? "Pick what happened first." : `Recorded in your name, ${persona.name}, with the time. This closes the task.`}
              </p>
            : <p className="text-center text-caption text-faint">Whoever asked is told. A bed move books the clean, a diet change reaches the kitchen. Tick the task off when the job is done.</p>}
        </div>
      )}
    </Sheet>
  );
}

function toastDid(did: string[]) {
  toast(did.length ? `Saved. ${did.join(" · ")}` : "Saved", "ok", { icon: "bolt" });
}
