"use client";
// Clinic appointments. The front desk asks for a time, the doctor accepts it, and checking in opens the clinic visit.
// The server refuses two things at once for a doctor, a patient or a room (api/app/appointments.py).
import { useEffect, useMemo, useState } from "react";
import { api, post } from "@/lib/api";
import { age, clock } from "@/lib/format";
import { DOCTOR_ROLES } from "@/lib/roles";
import { addDays, lanes, minuteOf, sameDay, startOfDay, weekStart } from "@/lib/schedule";
import { useHeal } from "@/lib/store";
import { toast } from "@/lib/toast";
import { useApi } from "@/lib/useApi";
import { Tips } from "../charts";
import { AllergyTag } from "../genes";
import { CountText } from "../motion";
import { Menu, MenuItem, Sheet } from "../overlay";
import { patientOptions, Picker } from "../picker";
import { Avatar, Button, Card, Chip, cx, Empty, ErrorNote, Field, Icon, inputCls, PageHeader, Pill, Segmented, Skeleton } from "../ui";
import { isoDay } from "./rota";

type Status = "requested" | "booked" | "arrived" | "done" | "missed" | "declined" | "cancelled";
interface Appt { id: number; patient_id: number; doctor_id: number; reason: string; starts_at: string; minutes: number; room: string | null; status: Status; note: string | null; created_by: string; encounter_id: number | null }
interface Doctor { id: number; name: string; role: string }
interface Book { items: Appt[]; rooms: string[]; doctors: Doctor[]; on_shift: [number, string][]; planned_days: string[] }

const LOOK: Record<Status, { word: string; icon: string; pill: string; color: string }> = {
  requested: { word: "Asked", icon: "hourglass_top", pill: "bg-[#ffd591] text-[#3a2300]", color: "var(--c-orange)" },
  booked: { word: "Booked", icon: "event_available", pill: "bg-primary text-on-primary", color: "var(--v-a)" },
  arrived: { word: "Here now", icon: "how_to_reg", pill: "bg-t1 text-surface", color: "var(--c-blue)" },
  done: { word: "Done", icon: "check_circle", pill: "bg-ok-bg text-ok", color: "var(--c-green)" },
  missed: { word: "Missed", icon: "person_off", pill: "bg-critical-bg text-critical", color: "var(--c-critical)" },
  declined: { word: "Declined", icon: "block", pill: "bg-well text-muted", color: "var(--v-hatch)" },
  cancelled: { word: "Cancelled", icon: "event_busy", pill: "bg-well text-muted", color: "var(--v-hatch)" },
};
const SHOW = [
  { id: "all", label: "All", has: null }, { id: "open", label: "To come", has: ["requested", "booked", "arrived"] }, { id: "done", label: "Done", has: ["done"] },
  { id: "off", label: "Missed or cancelled", has: ["missed", "declined", "cancelled"] },
] as const;
type Show = (typeof SHOW)[number]["id"];
type Period = "day" | "week" | "month";
const span = (p: Period, at: Date, n = 0): [Date, Date] =>
  p === "day" ? [addDays(at, n), addDays(at, n + 1)] : p === "week" ? [addDays(weekStart(at), n * 7), addDays(weekStart(at), n * 7 + 7)]
    : [new Date(at.getFullYear(), at.getMonth() + n, 1), new Date(at.getFullYear(), at.getMonth() + n + 1, 1)];
const endOf = (a: Appt) => new Date(+new Date(a.starts_at) + a.minutes * 60_000).toISOString();
const dm = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
const wd = (d: Date) => d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });

export function Appointments() {
  const h = useHeal();
  // "#appointments/new-12" opens the form for that patient.
  const forPatient = h.param?.startsWith("new-") ? Number(h.param.slice(4)) : null;
  const [period, setPeriod] = useState<Period>("week");
  const [at, setAt] = useState(() => startOfDay(new Date()));
  const [view, setView] = useState<"cards" | "calendar">("cards");
  const [show, setShow] = useState<Show>("all");
  const [whose, setWhose] = useState<string>(DOCTOR_ROLES.has(h.role) ? "me" : "all");
  const [form, setForm] = useState<{ move?: Appt; patient?: number; at?: Date } | null>(forPatient ? { patient: forPatient } : null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const kind: Period = view === "calendar" ? "week" : period;
  const [from, to] = span(kind, at), [before] = span(kind, at, -1);
  const main = useApi<Book>(`/api/appointments?start=${encodeURIComponent(before.toISOString())}&end=${encodeURIComponent(to.toISOString())}`);
  // Requests need an answer whatever week is on screen.
  const [soonFrom] = useState(() => new Date());
  const soon = useApi<Book>(`/api/appointments?start=${encodeURIComponent(soonFrom.toISOString())}&end=${encodeURIComponent(addDays(soonFrom, 60).toISOString())}`);
  const reload = () => { main.reload(); soon.reload(); };
  useEffect(() => { const i = setInterval(reload, 30_000); return () => clearInterval(i); }); // eslint-disable-line react-hooks/exhaustive-deps

  const doctors = (main.data ?? soon.data)?.doctors ?? [];
  const me = doctors.find((d) => d.id === h.user.id) ?? (h.user.role === "admin" ? doctors.find((d) => d.role === h.role) : undefined);
  const doctorId = whose === "all" ? null : whose === "me" ? me?.id ?? null : Number(whose);
  const mine = (a: Appt) => !doctorId || a.doctor_id === doctorId;
  const all = (main.data?.items ?? []).filter(mine);
  const now = all.filter((a) => new Date(a.starts_at) >= from), prev = all.filter((a) => new Date(a.starts_at) < from);
  const has = SHOW.find((s) => s.id === show)!.has as readonly string[] | null;
  const list = now.filter((a) => !has || has.includes(a.status));
  const asked = (soon.data?.items ?? []).filter((a) => a.status === "requested" && mine(a));
  const doctorOf = (a: Appt) => doctors.find((d) => d.id === a.doctor_id);
  const own = (a: Appt) => !!me && me.id === a.doctor_id;
  const offShift = (a: Appt) => { const d = isoDay(new Date(a.starts_at)), b = main.data; return !!b && ["requested", "booked"].includes(a.status) && b.planned_days.includes(d) && !b.on_shift.some(([u, x]) => u === a.doctor_id && x === d); };

  async function step(a: Appt, status: Status, said: string) {
    if (busy) return;
    setBusy(true); setErr(null);
    try { await api(`/api/appointments/${a.id}`, { method: "PATCH", body: JSON.stringify({ status }) }); toast(said); if (status === "arrived" || status === "done") h.reload(); }
    catch (e) { setErr((e as Error).message); } finally { setBusy(false); reload(); }
  }
  // Today and what comes next lead; days already gone follow, the latest first.
  const today = +startOfDay(new Date()), dayKeys = [...new Set(list.map((a) => +startOfDay(new Date(a.starts_at))))].sort((a, b) => a - b);
  const days = [...dayKeys.filter((d) => d >= today), ...dayKeys.filter((d) => d < today).reverse()];
  const label = kind === "day" ? wd(from) : kind === "week" ? `${dm(from)} – ${dm(addDays(to, -1))}` : from.toLocaleDateString("en-GB", { month: "long", year: "numeric" });
  const here = +span(kind, startOfDay(new Date()))[0] === +from;
  const card = (a: Appt) => <ApptCard key={a.id} a={a} doctor={whose === "me" ? undefined : doctorOf(a)} own={own(a)} desk={!DOCTOR_ROLES.has(h.role)} off={offShift(a)} busy={busy} onStep={step} onMove={() => setForm({ move: a })} />;

  return (
    <>
      <PageHeader eyebrow={DOCTOR_ROLES.has(h.role) ? "My clinic" : "Front desk"} title="Appointments" help="The front desk asks for a time and the doctor accepts it. Checking in opens the clinic visit. Staff only: patients do not see this page."
        actions={<Button variant="primary" icon="add" onClick={() => setForm({})}>New appointment</Button>} />
      <div className="mb-4 flex flex-wrap items-center gap-2.5 rounded-card bg-surface p-2.5 shadow-card">
        <div className="flex items-center">
          <button aria-label="Earlier" onClick={() => setAt(span(kind, at, -1)[0])} className="fx-icon grid h-9 w-9 coarse:h-11 coarse:w-11 place-items-center rounded-full text-muted hover:bg-well"><Icon name="chevron_left" size={20} /></button>
          <button aria-label="Later" onClick={() => setAt(span(kind, at, 1)[0])} className="fx-icon grid h-9 w-9 coarse:h-11 coarse:w-11 place-items-center rounded-full text-muted hover:bg-well"><Icon name="chevron_right" size={20} /></button>
          <b className="mx-1 text-title tnum" aria-live="polite">{label}</b>
          {!here && <Button size="sm" variant="ghost" onClick={() => setAt(startOfDay(new Date()))}>Today</Button>}
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-2.5 @3xl/page:ml-auto">
          {view === "cards" && <Segmented value={period} onChange={setPeriod} options={[{ id: "day", label: "Day" }, { id: "week", label: "Week" }, { id: "month", label: "Month" }]} />}
          <select aria-label="Whose appointments" value={whose} onChange={(e) => setWhose(e.target.value)} className={cx(inputCls, "!h-9 coarse:!h-11 !w-auto max-w-48 font-medium")}>
            {DOCTOR_ROLES.has(h.role) && <option value="me">My clinic</option>}
            <option value="all">All doctors</option>
            {doctors.filter((d) => d.id !== me?.id).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
          <Segmented value={view} onChange={setView} options={[{ id: "cards", label: "Cards" }, { id: "calendar", label: "Calendar" }]} />
        </div>
      </div>
      {(err ?? main.error) && <div className="mb-4"><ErrorNote error={(err ?? main.error)!} /></div>}
      <div className="grid items-start gap-4 @4xl/page:grid-cols-[19rem_minmax(0,1fr)]">
        <div className="space-y-4">
          <Totals now={now} prev={prev} from={from} to={to} period={kind} show={show} onShow={setShow} />
          <Card title={own({ doctor_id: doctorId ?? -1 } as Appt) ? "Waiting for your answer" : "Waiting for the doctor"} bodyClass="p-3 pt-1" action={asked.length ? <Pill tone="warn">{asked.length}</Pill> : undefined}>
            {!soon.data && <Skeleton className="h-24" />}
            {soon.data && !asked.length && <p className="flex items-center gap-2 px-1 py-2 text-muted"><Icon name="check_circle" size={19} className="text-ok" />Every request is answered</p>}
            <ul className="space-y-2.5">
              {asked.slice(0, 5).map((a) => { const p = h.patient(a.patient_id); return (
                <li key={a.id} className="rounded-[14px] border border-line p-3">
                  <div className="flex items-start gap-2.5"><Avatar name={p?.full_name ?? "?"} size={36} />
                    <div className="min-w-0 flex-1"><p className="truncate font-semibold">{p?.full_name}</p><p className="text-caption text-ink-2 tnum">{wd(new Date(a.starts_at))}, {clock(a.starts_at)}–{clock(endOf(a))}</p><p className="truncate text-caption text-muted">{a.reason}</p>{!own(a) && <p className="truncate text-caption text-muted">For {doctorOf(a)?.name}</p>}</div></div>
                  {own(a) && <div className="mt-2.5 grid grid-cols-2 gap-2">
                    <button disabled={busy} onClick={() => step(a, "declined", "Declined")} className="fx-danger rounded-[10px] bg-critical-bg py-1.5 coarse:min-h-11 text-body font-semibold text-critical">Decline</button>
                    <button disabled={busy} onClick={() => step(a, "booked", "Accepted")} className="fx-soft rounded-[10px] bg-primary-soft py-1.5 coarse:min-h-11 text-body font-semibold text-primary">Accept</button>
                  </div>}
                </li>); })}
            </ul>
            {asked.length > 5 && <p className="px-1 pt-2 text-caption text-muted">{asked.length - 5} more after these</p>}
          </Card>
        </div>
        {!main.data ? <div className="grid gap-4 @xl/page:grid-cols-2">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-44 rounded-card" />)}</div>
          : view === "calendar" ? <WeekGrid from={from} list={list} off={offShift} onNew={(d) => setForm({ at: d })} onOpen={(a) => { setPeriod("day"); setAt(startOfDay(new Date(a.starts_at))); setView("cards"); }} />
          : !list.length ? <div className="rounded-card border border-dashed border-line-strong py-10"><Empty icon="event_available" title={now.length ? "None of this kind" : "No appointments"} action={<Button icon="add" onClick={() => setForm({})}>New appointment</Button>} /></div>
          : (
            <div className="space-y-5">
              {days.map((d) => (
                <section key={d}>
                  <h2 className="mb-2 flex items-center gap-2 text-title font-semibold">{sameDay(new Date(d), new Date()) ? "Today" : wd(new Date(d))}<span className="text-caption font-medium text-muted tnum">{list.filter((a) => sameDay(new Date(a.starts_at), new Date(d))).length}</span></h2>
                  <div className="grid gap-3.5 @xl/page:grid-cols-2 @6xl/page:grid-cols-3">{list.filter((a) => sameDay(new Date(a.starts_at), new Date(d))).map(card)}</div>
                </section>
              ))}
            </div>
          )}
      </div>
      <Sheet open={!!form} onClose={() => setForm(null)} width={480} title={form?.move ? "Move appointment" : "New appointment"} subtitle={form?.move ? h.patient(form.move.patient_id)?.full_name : undefined}>
        {form && doctors.length > 0 && <BookForm key={`${form.move?.id}-${form.patient}-${form.at}`} {...form} doctors={doctors} rooms={(main.data ?? soon.data)!.rooms} me={me} preset={doctorId}
          onDone={(a) => { setForm(null); toast(a.status === "requested" ? "Sent to the doctor to accept" : "Appointment booked"); setAt(startOfDay(new Date(a.starts_at))); reload(); }} />}
      </Sheet>
    </>
  );
}

// ---------------------------------------------------------------- the four numbers, each with its own small graph
function Totals({ now, prev, from, to, period, show, onShow }: { now: Appt[]; prev: Appt[]; from: Date; to: Date; period: Period; show: Show; onShow: (s: Show) => void }) {
  const days = Math.round((+to - +from) / 86_400_000);
  // A day is drawn by the hour, a week and a month by the day.
  const cols = period === "day" ? 10 : days;
  const colOf = (a: Appt) => { const d = new Date(a.starts_at); return period === "day" ? Math.max(0, Math.min(9, d.getHours() - 8)) : Math.round((+startOfDay(d) - +from) / 86_400_000); };
  const rows: { id: Show; label: string; icon: string; color: string; ink: string; has: readonly Status[] | null }[] = [
    { id: "all", label: "Total", icon: "calendar_month", color: "var(--v-a)", ink: "bg-primary-soft text-primary", has: null },
    { id: "done", label: "Done", icon: "event_available", color: "var(--c-green)", ink: "bg-ok-bg text-ok", has: ["done"] },
    { id: "open", label: "To come", icon: "event_upcoming", color: "var(--c-orange)", ink: "bg-t2-bg text-t2", has: ["requested", "booked", "arrived"] },
    { id: "off", label: "Missed or cancelled", icon: "event_busy", color: "var(--c-critical)", ink: "bg-critical-bg text-critical", has: ["missed", "declined", "cancelled"] },
  ];
  const most = Math.max(1, ...Array.from({ length: cols }, (_, i) => now.filter((a) => colOf(a) === i).length));
  return (
    <Card bodyClass="p-3"><Tips><div className="space-y-2.5">
      {rows.map((r) => {
        const l = now.filter((a) => !r.has || r.has.includes(a.status)), was = prev.filter((a) => !r.has || r.has.includes(a.status)).length, diff = l.length - was;
        return (
          <button key={r.id} aria-pressed={show === r.id} onClick={() => onShow(r.id)} className={cx("fx-toggle flex w-full items-center gap-3 rounded-[14px] border p-2.5 text-left", show === r.id ? "border-primary bg-primary-soft/50" : "border-line hover:bg-well")}>
            <span className={cx("grid h-11 w-11 shrink-0 place-items-center rounded-[12px]", r.ink)}><Icon name={r.icon} size={22} fill /></span>
            <span className="min-w-0 flex-1"><span className="block text-caption font-medium text-ink-2">{r.label}</span><span className="flex items-baseline gap-2"><b className="text-heading leading-7 font-bold tnum"><CountText value={l.length} /></b>
              {prev.length > 0 && r.id !== "open" && <span className="text-caption text-muted tnum">{diff > 0 ? "+" : ""}{diff || "same"} vs {period === "day" ? "day before" : `last ${period}`}</span>}</span></span>
            <span aria-hidden className="flex h-8 w-14 shrink-0 items-end gap-px">{Array.from({ length: cols }, (_, i) => { const n = l.filter((a) => colOf(a) === i).length; return <span key={i} className="flex-1 rounded-t-[2px]" style={{ height: n ? `${Math.max(18, (n / most) * 100)}%` : 2, background: n ? r.color : "var(--v-hatch)" }} />; })}</span>
          </button>
        );
      })}
    </div></Tips></Card>
  );
}

// ---------------------------------------------------------------- one appointment
function ApptCard({ a, doctor, own, desk, off, busy, onStep, onMove }: { a: Appt; doctor?: Doctor; own: boolean; desk: boolean; off: boolean; busy: boolean; onStep: (a: Appt, s: Status, said: string) => void; onMove: () => void }) {
  const h = useHeal();
  const p = h.patient(a.patient_id), s = LOOK[a.status];
  const today = sameDay(new Date(a.starts_at), new Date()), past = new Date(a.starts_at) < new Date(), closed = ["done", "missed", "declined", "cancelled"].includes(a.status);
  const can = own || desk;
  const main: [Status, string, string, string] | null = !can ? null : a.status === "requested" && own ? ["booked", "Accept", "check", "Accepted"] : a.status === "booked" && (today || past) ? ["arrived", "Check in", "how_to_reg", "Checked in. The clinic visit is open."] : a.status === "arrived" && own ? ["done", "Finish visit", "check", "Visit finished"] : null;
  return (
    <article className={cx("relative flex flex-col rounded-card bg-surface p-3.5 shadow-card animate-rise", ["declined", "cancelled"].includes(a.status) && "opacity-70")}>
      <div className="flex items-center justify-between gap-2">
        <span className={cx("flex items-center gap-1.5 rounded-full px-3 py-1 text-caption font-semibold tnum", s.pill)}><Icon name={s.icon} size={15} fill />{clock(a.starts_at)}–{clock(endOf(a))}</span>
        <span className="flex items-center gap-1"><span className="text-caption font-medium text-muted">{s.word}</span>
          <Menu label={`More for ${p?.full_name}`} width={220} trigger={() => <span className="fx-icon grid h-8 w-8 coarse:h-11 coarse:w-11 place-items-center rounded-full text-muted hover:bg-well"><Icon name="more_vert" size={19} /></span>}>
            <MenuItem icon="person" label="Open patient" onClick={() => h.go("patient", a.patient_id)} />
            {can && !closed && a.status !== "arrived" && <MenuItem icon="edit_calendar" label="Move" onClick={onMove} />}
            {can && a.status === "booked" && past && <MenuItem icon="person_off" label="Did not come" onClick={() => onStep(a, "missed", "Marked as missed")} />}
            {own && a.status === "booked" && <MenuItem icon="check" label="Finish visit" onClick={() => onStep(a, "done", "Visit finished")} />}
            {own && a.status === "requested" && <MenuItem icon="block" label="Decline" destructive onClick={() => onStep(a, "declined", "Declined")} />}
            {can && ["requested", "booked"].includes(a.status) && <MenuItem icon="event_busy" label="Cancel appointment" destructive onClick={() => onStep(a, "cancelled", "Appointment cancelled")} />}
          </Menu></span>
      </div>
      <h3 className="mt-3 text-title leading-6 font-semibold">{a.reason}</h3>
      <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-caption text-muted">
        {a.room && <span className="flex items-center gap-1"><Icon name={a.room === "Telephone" ? "call" : a.room === "Video" ? "videocam" : "meeting_room"} size={15} />{a.room}</span>}
        {doctor && <span className="flex items-center gap-1"><Icon name="stethoscope" size={15} />{doctor.name}</span>}
        {off && <span className="flex items-center gap-1 font-semibold text-t2"><Icon name="event_busy" size={15} />Not on shift that day</span>}
      </p>
      <div className="mt-auto pt-3">
        <div className="flex items-center gap-2.5 border-t border-line pt-3">
          <button onClick={() => h.go("patient", a.patient_id)} className="flex min-w-0 flex-1 items-center gap-2.5 text-left coarse:min-h-11"><Avatar name={p?.full_name ?? "?"} size={38} /><span className="min-w-0"><span className="block truncate font-semibold hover:underline">{p?.full_name ?? "Patient"}</span><span className="block text-caption text-muted">{p ? `${p.sex === "F" ? "Female" : p.sex === "M" ? "Male" : "Other"}, ${age(p.date_of_birth)}` : ""}</span></span></button>
          {main && <Button size="sm" variant="primary" icon={main[2]} disabled={busy} onClick={() => onStep(a, main[0], main[3])}>{main[1]}</Button>}
        </div>
      </div>
    </article>
  );
}

// ---------------------------------------------------------------- the week by the hour
const OPEN = 8, CLOSE = 18, HOUR = 72;
function WeekGrid({ from, list, off, onNew, onOpen }: { from: Date; list: Appt[]; off: (a: Appt) => boolean; onNew: (d: Date) => void; onOpen: (a: Appt) => void }) {
  const h = useHeal();
  const now = new Date();
  const weekend = list.some((a) => [0, 6].includes(new Date(a.starts_at).getDay()));
  const days = Array.from({ length: weekend ? 7 : 5 }, (_, i) => addDays(from, i));
  return (
    <Card bodyClass="overflow-x-auto scrollbar-thin p-3">
      <div className="grid min-w-[640px]" style={{ gridTemplateColumns: `3rem repeat(${days.length}, minmax(0, 1fr))` }}>
        <span />
        {days.map((d) => <div key={+d} className={cx("rounded-t-[12px] py-2 text-center", sameDay(d, now) && "bg-primary-soft text-primary")}><span className="block text-caption font-medium">{d.toLocaleDateString("en-GB", { weekday: "short" })}</span><b className="text-title tnum">{d.getDate()}</b></div>)}
        <div className="relative" style={{ height: (CLOSE - OPEN) * HOUR }}>{Array.from({ length: CLOSE - OPEN }, (_, i) => <span key={i} className="absolute right-2 -translate-y-1/2 text-caption text-muted tnum" style={{ top: i * HOUR + 8 }}>{String(OPEN + i).padStart(2, "0")}:00</span>)}</div>
        {days.map((d) => {
          const blocks = lanes(list.filter((a) => sameDay(new Date(a.starts_at), d)).map((a) => { const f = Math.max(0, Math.min((CLOSE - OPEN) * 60 - 30, minuteOf(new Date(a.starts_at)) - OPEN * 60)); return { a, from: f, to: f + Math.max(30, a.minutes) }; }));
          const line = sameDay(d, now) ? minuteOf(now) - OPEN * 60 : -1;
          return (
            <div key={+d} className={cx("relative border-l border-line", sameDay(d, now) && "bg-primary-soft/40")}>
              {Array.from({ length: CLOSE - OPEN }, (_, i) => { const t = new Date(d.getFullYear(), d.getMonth(), d.getDate(), OPEN + i); return (
                <button key={i} disabled={t < now} aria-label={`New appointment ${wd(d)} ${OPEN + i}:00`} onClick={() => onNew(t)} className="group/slot absolute inset-x-0 grid place-items-center border-t border-line text-primary enabled:hover:bg-primary-soft" style={{ top: i * HOUR, height: HOUR }}><Icon name="add" size={18} className="opacity-0 group-enabled/slot:group-hover/slot:opacity-100 group-focus-visible/slot:opacity-100" /></button>); })}
              {blocks.map(({ a, from: f, to: t, lane, of }) => { const s = LOOK[a.status], name = h.patient(a.patient_id)?.full_name ?? "Patient"; return (
                <button key={a.id} onClick={() => onOpen(a)} title={`${clock(a.starts_at)} ${name}, ${a.reason} (${s.word}${off(a) ? ", not on shift" : ""})`} className={cx("absolute overflow-hidden rounded-[9px] px-2 py-0.5 text-left text-caption leading-[15px] shadow-card hover:z-10 hover:ring-2 hover:ring-primary", s.pill)}
                  style={{ top: (f / 60) * HOUR + 1, height: ((t - f) / 60) * HOUR - 2, left: `calc(${(lane / of) * 100}% + 2px)`, width: `calc(${100 / of}% - 4px)` }}><b className="block truncate">{name}</b><span className="block truncate tnum">{clock(a.starts_at)} {s.word}</span></button>); })}
              {line >= 0 && line <= (CLOSE - OPEN) * 60 && <span aria-hidden className="pointer-events-none absolute inset-x-0 z-10 h-0.5 bg-sys-red" style={{ top: (line / 60) * HOUR }}><span className="absolute -top-[3px] -left-1 h-2 w-2 rounded-full bg-sys-red" /></span>}
            </div>
          );
        })}
      </div>
    </Card>
  );
}

// ---------------------------------------------------------------- book or move
const REASONS = ["Follow-up", "Blood pressure check", "Diabetes review", "Test results", "Wound check", "After hospital"];
function BookForm({ move, patient, at, doctors, rooms, me, preset, onDone }: { move?: Appt; patient?: number; at?: Date; doctors: Doctor[]; rooms: string[]; me?: Doctor; preset: number | null; onDone: (a: Appt) => void }) {
  const h = useHeal();
  const [pid, setPid] = useState(String(move?.patient_id ?? patient ?? ""));
  const [doctor, setDoctor] = useState(String(move?.doctor_id ?? preset ?? me?.id ?? doctors.find((d) => d.role === "clinic_doctor")?.id ?? doctors[0].id));
  const [reason, setReason] = useState(move?.reason ?? "");
  const [minutes, setMinutes] = useState(move?.minutes ?? 30);
  const [room, setRoom] = useState(move?.room ?? rooms[0]);
  const [day, setDay] = useState(() => isoDay(at ?? (move && new Date(move.starts_at) > new Date() ? new Date(move.starts_at) : new Date())));
  const [slot, setSlot] = useState<number | null>(at ? minuteOf(at) : null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const base = useMemo(() => new Date(`${day}T00:00:00`), [day]);
  const ok = !Number.isNaN(+base);
  const { data, error } = useApi<Book>(ok ? `/api/appointments?start=${encodeURIComponent(base.toISOString())}&end=${encodeURIComponent(addDays(base, 1).toISOString())}` : null);
  const live = (data?.items ?? []).filter((a) => a.id !== move?.id && ["requested", "booked", "arrived"].includes(a.status));
  const taken = (m: number): string | null => {
    const s = +base + m * 60_000, e = s + minutes * 60_000;
    if (s < Date.now()) return "Past";
    for (const a of live) {
      const x = +new Date(a.starts_at), y = x + a.minutes * 60_000;
      if (x >= e || y <= s) continue;
      if (a.doctor_id === Number(doctor)) return "Doctor busy";
      if (a.patient_id === Number(pid)) return "Patient busy";
      if (room.startsWith("Room") && a.room === room) return `${room} taken`;
    }
    return null;
  };
  const slots = Array.from({ length: 19 }, (_, i) => 8 * 60 + i * 30);
  const off = !!data && data.planned_days.includes(day) && !data.on_shift.some(([u, d]) => u === Number(doctor) && d === day);
  const p = pid ? h.patient(Number(pid)) : undefined;
  const good = pid && reason.trim().length > 1 && slot != null && ok && !taken(slot);
  async function save() {
    if (!good || busy) return;
    setBusy(true); setErr(null);
    const starts_at = new Date(+base + slot! * 60_000).toISOString();
    try {
      onDone(move ? await api<Appt>(`/api/appointments/${move.id}`, { method: "PATCH", body: JSON.stringify({ starts_at, minutes, room }) })
        : await post<Appt>("/api/appointments", { patient_id: Number(pid), doctor_id: Number(doctor), reason: reason.trim(), starts_at, minutes, room }));
    } catch (e) { setErr((e as Error).message); setBusy(false); }
  }
  return (
    <div className="space-y-4">
      {!move && (
        <div className="space-y-4 rounded-card bg-surface p-4 shadow-card">
          <Field label="Patient"><Picker value={pid} onChange={setPid} options={patientOptions(h)} placeholder="Choose a patient" /></Field>
          {p && <AllergyTag p={p} />}
          <Field label="Doctor"><select value={doctor} onChange={(e) => setDoctor(e.target.value)} className={inputCls}>{doctors.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></Field>
          <Field label="Reason"><input value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} placeholder="Why are they coming?" className={inputCls} /></Field>
          <div className="flex flex-wrap gap-1.5">{REASONS.map((r) => <Chip key={r} on={reason === r} onClick={() => setReason(r)}>{r}</Chip>)}</div>
        </div>
      )}
      <div className="space-y-4 rounded-card bg-surface p-4 shadow-card">
        <div className="grid grid-cols-2 gap-3">
          <Field label="Day"><input type="date" value={day} min={isoDay(new Date())} onChange={(e) => { setDay(e.target.value); setSlot(null); }} className={inputCls} /></Field>
          <Field label="Where"><select value={room} onChange={(e) => setRoom(e.target.value)} className={inputCls}>{rooms.map((r) => <option key={r}>{r}</option>)}</select></Field>
        </div>
        <Field label="How long"><Segmented value={String(minutes)} onChange={(v) => setMinutes(Number(v))} options={["15", "30", "45", "60"].map((m) => ({ id: m, label: `${m} min` }))} /></Field>
        {off && <p className="flex items-center gap-2 rounded-[10px] bg-t2-bg px-3 py-2 font-medium text-t2"><Icon name="event_busy" size={18} />{doctors.find((d) => d.id === Number(doctor))?.name} is not on shift that day</p>}
        <div role="group" aria-label="Time">
          <p className="mb-1.5 text-caption font-medium text-ink-2">Time</p>
          {error ? <ErrorNote error={error} /> : !data ? <Skeleton className="h-32" /> : (
            <div className="grid grid-cols-4 gap-1.5">
              {slots.map((m) => { const why = taken(m), t = `${String(Math.floor(m / 60)).padStart(2, "0")}:${m % 60 ? "30" : "00"}`; return (
                <button key={m} type="button" disabled={!!why} aria-pressed={slot === m} title={why ?? "Free"} onClick={() => setSlot(m)}
                  className={cx("fx-toggle rounded-[10px] py-1.5 coarse:min-h-11 text-body font-semibold tnum", slot === m && !why ? "bg-primary text-on-primary" : why ? "hatch bg-well text-faint line-through" : "bg-primary-soft text-primary hover:ring-2 hover:ring-primary")}>{t}</button>); })}
            </div>
          )}
        </div>
      </div>
      {err && <ErrorNote error={err} />}
      <Button variant="primary" className="w-full" disabled={!good || busy} onClick={save}>{busy ? "Saving…" : move ? "Move" : me && me.id === Number(doctor) ? "Book" : "Ask the doctor"}</Button>
    </div>
  );
}
