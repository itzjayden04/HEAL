"use client";
// The shift planner. Each square is one team on one shift: how many are on, out of how many are needed.
// The server says who may take a shift and why not (api/app/rota.py); people decide.
import { useEffect, useMemo, useRef, useState } from "react";
import { api, post } from "@/lib/api";
import { addDays, weekStart } from "@/lib/schedule";
import { useHeal } from "@/lib/store";
import { toast } from "@/lib/toast";
import type { StaffStats } from "@/lib/types";
import { useApi } from "@/lib/useApi";
import { DotColumns, HalfGauge, Tips } from "../charts";
import { CountText } from "../motion";
import { Sheet } from "../overlay";
import { Avatar, Button, Card, cx, ErrorNote, Icon, Info, Segmented, Skeleton } from "../ui";
import { AgentBall, DotStat } from "./admin-home";

type Kind = "day" | "night";
interface Cell { day: string; kind: Kind; team: string; need: number; on: number[]; free: { id: number; why: string | null; may: boolean }[] }
interface Person { id: number; name: string; role: string; team: string; hours: number }
interface Week { start: string; teams: string[]; week_hours: number; planned: boolean; people: Person[]; cells: Cell[] }

const TEAM_ICON: Record<string, string> = { Doctors: "stethoscope", Nursing: "ecg_heart", Diagnostics: "science", "Pharmacy and allied health": "medication", Operations: "transfer_within_a_station" };
const short = (team: string) => (team === "Pharmacy and allied health" ? "Pharmacy, allied" : team);
export const isoDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const dateOf = (iso: string) => new Date(`${iso}T00:00:00`);
const dayName = (iso: string) => dateOf(iso).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "short" });
/** The shift running at this moment. After midnight that is still last evening's night shift. */
function shiftNow(now = new Date()): { day: string; kind: Kind } {
  const h = now.getHours();
  return h >= 8 && h < 20 ? { day: isoDay(now), kind: "day" } : { day: isoDay(h < 8 ? addDays(now, -1) : now), kind: "night" };
}
const today = () => isoDay(new Date());
const rank = (c: { day: string; kind: Kind }) => `${c.day}${c.kind === "day" ? 0 : 1}`;
const gap = (c: Cell) => Math.max(0, c.need - c.on.length);
const when = (c: { day: string; kind: Kind }) => {
  const now = shiftNow();
  if (rank(c) === rank(now)) return "Now";
  const n = Math.round((+dateOf(c.day) - +dateOf(isoDay(new Date()))) / 86_400_000);
  if (n === 0) return c.kind === "day" ? "Today" : "Tonight";
  const wkd = dateOf(c.day).toLocaleDateString("en-GB", { weekday: "short", day: "numeric" });
  if (n === 1) return c.kind === "day" ? "Tomorrow" : "Tomorrow night";
  return `${wkd}${c.kind === "night" ? " night" : ""}`;
};
const state = (c: Cell): "full" | "near" | "short" => (!gap(c) ? "full" : gap(c) > 1 || !c.on.length ? "short" : "near");
const LOOK = {
  full: { cls: "bg-ok-bg text-ok", icon: "check_circle", label: "Full" },
  near: { cls: "bg-t2-bg text-t2", icon: "person_alert", label: "One short" },
  short: { cls: "bg-critical-bg text-critical", icon: "error", label: "Nobody, or two short" },
};

export function ShiftPlanner({ stats, onAccounts }: { stats: StaffStats | null; onAccounts: () => void }) {
  const { go } = useHeal();
  const now = shiftNow();
  const home = isoDay(weekStart(dateOf(now.day)));
  const [start, setStart] = useState(home);
  const [by, setBy] = useState<"teams" | "people">("teams");
  const [pick, setPick] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const thisWeek = useApi<Week>(`/api/rota?start=${home}`);
  const otherWeek = useApi<Week>(start === home ? null : `/api/rota?start=${start}`);
  const cur = thisWeek.data, wk = start === home ? cur : otherWeek.data;
  const reload = () => { thisWeek.reload(); otherWeek.reload(); };
  const error = err ?? thisWeek.error ?? otherWeek.error;

  async function act(run: () => Promise<unknown>, said?: string) {
    if (busy) return;
    setBusy(true); setErr(null);
    try { await run(); if (said) toast(said); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); reload(); }
  }
  const add = (c: Cell, id: number, over = false) => act(() => post("/api/rota/shifts", { user_id: id, day: c.day, kind: c.kind, over }), "Shift added");
  const step = (n: number) => { setErr(null); setStart(isoDay(addDays(dateOf(start), n * 7))); };

  const cell = wk?.cells.find((c) => `${rank(c)}${c.team}` === pick) ?? null;
  return (
    <>
      <RotaStats week={cur} stats={stats} now={now} />
      {cur && <Cover week={cur} now={now} busy={busy} onAdd={add} onOpen={(c) => { setStart(home); setPick(`${rank(c)}${c.team}`); }} />}
      {error && <div className="mb-4"><ErrorNote error={error} /></div>}
      <div className="grid items-start gap-5 @5xl/page:grid-cols-[minmax(0,1fr)_19rem]">
        <Card title="Shift planner" help="Day is 08:00 to 20:00, night is 20:00 to 08:00. Each square shows how many are on, out of how many are needed. Tap one to change it." bodyClass="pb-4"
          action={
            <div className="flex flex-wrap items-center justify-end gap-2">
              <Segmented value={by} onChange={setBy} options={[{ id: "teams", label: "Teams" }, { id: "people", label: "People" }]} />
              <div className="flex items-center">
                <button aria-label="Previous week" onClick={() => step(-1)} className="fx-icon grid h-9 w-9 coarse:h-11 coarse:w-11 place-items-center rounded-full text-muted hover:bg-well"><Icon name="chevron_left" size={20} /></button>
                <button onClick={() => setStart(home)} disabled={start === home} className="rounded-full px-2 py-1 coarse:min-h-11 text-caption font-semibold tnum enabled:text-primary">
                  {start === home ? "This week" : `${dateOf(start).toLocaleDateString("en-GB", { day: "numeric", month: "short" })} – ${addDays(dateOf(start), 6).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}`}
                </button>
                <button aria-label="Next week" onClick={() => step(1)} className="fx-icon grid h-9 w-9 coarse:h-11 coarse:w-11 place-items-center rounded-full text-muted hover:bg-well"><Icon name="chevron_right" size={20} /></button>
              </div>
            </div>
          }>
          {!wk ? <Skeleton className="mx-4 h-72" /> : (
            <>
              {!wk.planned && (
                <div className="mx-4 mb-3 flex flex-wrap items-center gap-3 rounded-[14px] bg-primary-soft p-3">
                  <Icon name="event_upcoming" size={20} className="text-primary" /><span className="min-w-0 flex-1 font-semibold">Nothing planned for this week</span>
                  <Button size="sm" variant="primary" icon="content_copy" disabled={busy} onClick={() => act(async () => {
                    const r = await post<{ made: number; left: number }>("/api/rota/copy-week", { start }); toast(`${r.made} shifts copied${r.left ? `, ${r.left} left open` : ""}`);
                  })}>Copy the week before</Button>
                </div>
              )}
              {by === "teams" ? <TeamGrid week={wk} now={now} pick={pick} onPick={(c) => setPick(`${rank(c)}${c.team}`)} /> : <PeopleGrid week={wk} onPick={(c) => setPick(`${rank(c)}${c.team}`)} />}
              <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1 px-4 text-caption text-ink-2">
                {by === "teams" ? (["full", "near", "short"] as const).map((s) => <li key={s} className="flex items-center gap-1.5"><span className={cx("grid h-5 w-5 place-items-center rounded-[6px]", LOOK[s].cls)}><Icon name={LOOK[s].icon} size={13} /></span>{LOOK[s].label}</li>)
                  : <><li className="flex items-center gap-1.5"><Mark kind="day" />Day</li><li className="flex items-center gap-1.5"><Mark kind="night" />Night</li></>}
              </ul>
            </>
          )}
        </Card>
        <StaffAlerts week={cur} stats={stats} now={now} onOpen={(c) => { setStart(home); setPick(`${rank(c)}${c.team}`); }} onAccounts={onAccounts} onLog={() => go("audit")} />
      </div>
      <Sheet open={!!cell} onClose={() => { setPick(null); setErr(null); }} width={440} title={cell ? short(cell.team) : ""}
        subtitle={cell ? `${dayName(cell.day)}, ${cell.kind === "day" ? "day 08:00–20:00" : "night 20:00–08:00"}` : undefined}>
        {cell && wk && <CellPanel c={cell} week={wk} busy={busy} error={err} onAdd={(id, over) => add(cell, id, over)}
          onRemove={(id) => act(() => api(`/api/rota/shifts/${id}/${cell.day}`, { method: "DELETE" }), "Shift removed")}
          onNeed={(need) => act(() => api("/api/rota/needs", { method: "PUT", body: JSON.stringify({ team: cell.team, kind: cell.kind, need }) }))} />}
      </Sheet>
    </>
  );
}

// ---------------------------------------------------------------- the four numbers
function RotaStats({ week, stats, now }: { week: Week | null; stats: StaffStats | null; now: { day: string; kind: Kind } }) {
  if (!week || !stats) return <div className="mb-5 grid gap-4 @xl/page:grid-cols-2 @5xl/page:grid-cols-4">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-[168px] rounded-card" />)}</div>;
  const live = (week?.cells ?? []).filter((c) => rank(c) === rank(now));
  const on = live.reduce((s, c) => s + c.on.length, 0), need = live.reduce((s, c) => s + c.need, 0);
  const posts = live.flatMap((c) => Array.from({ length: Math.max(c.need, c.on.length) }, (_, i) => ({ team: c.team, on: i < c.on.length, name: week!.people.find((p) => p.id === c.on[i])?.name })));
  const shifts = [...new Set((week?.cells ?? []).map(rank))].map((r) => (week?.cells ?? []).filter((c) => rank(c) === r));
  const ahead = shifts.filter((s) => rank(s[0]) >= rank(now));
  const open = ahead.flat().reduce((s, c) => s + gap(c), 0);
  const users = (stats?.users ?? []).filter((u) => u.active);
  const online = [...users].sort((a, b) => Number(b.online) - Number(a.online));
  const busy = [...users].filter((u) => u.actions_24h > 0).sort((a, b) => b.actions_24h - a.actions_24h).slice(0, 18);
  const top = Math.max(1, ...busy.map((u) => u.actions_24h));
  return (
    <div className="mb-5 grid gap-4 @xl/page:grid-cols-2 @5xl/page:grid-cols-4">
      <DotStat label="On shift now" icon={now.kind === "day" ? "light_mode" : "bedtime"} value={week ? `${on}/${need}` : "–"} hint={`${now.kind === "day" ? "Day" : "Night"} shift`} help="One dot is one place to fill on the shift running now. Pale is empty.">
        <DotColumns label={`${on} of ${need} on shift`} rows={2} size={16} cols={Array.from({ length: Math.ceil(posts.length / 2) || 4 }, (_, i) => posts.slice(i * 2, i * 2 + 2)).map((p) => ({
          tip: p.length ? p.map((x) => x.name ?? `${short(x.team)}: empty`).join(", ") : "No place here", dots: p.length, colors: p.map((x) => (x.on ? "var(--v-a)" : "var(--v-soft)")) }))} />
      </DotStat>
      <DotStat label="Signed in" icon="login" value={stats ? users.filter((u) => u.online).length : "–"} hint={`of ${users.length} active accounts`} help="Signed in within the last 12 hours. One dot is one account.">
        <DotColumns label={`${users.filter((u) => u.online).length} signed in`} rows={3} size={9} cols={Array.from({ length: Math.ceil(online.length / 3) || 12 }, (_, i) => online.slice(i * 3, i * 3 + 3)).map((l) => ({
          tip: l.map((u) => `${u.display_name}${u.online ? " (in)" : ""}`).join(", "), dots: l.length, colors: l.map((u) => (u.online ? "var(--v-a)" : "var(--v-soft)")) }))} />
      </DotStat>
      <DotStat label="Open shifts this week" icon="event_busy" value={week ? open : "–"} hint={open ? "From now to Sunday" : "Every place is filled"} help="One column is one shift, Monday to Sunday. One dot is one empty place.">
        <DotColumns label={`${open} open shifts`} rows={3} size={10} cols={(shifts.length ? shifts : []).map((s) => {
          const n = s.reduce((t, c) => t + gap(c), 0), past = rank(s[0]) < rank(now);
          return { tip: `${dayName(s[0].day)} ${s[0].kind}: ${n ? `${n} open` : "full"}`, dots: n, color: past ? "var(--v-soft)" : "var(--c-orange)" };
        })} />
      </DotStat>
      <DotStat label="Actions in 24 hours" icon="bolt" value={stats?.totals.actions_24h ?? "–"} hint="Sign-offs, jobs, notes, sign-ins" help="One column is one person, the busiest first.">
        <DotColumns label="Busiest people" rows={3} size={9} cols={busy.concat(Array(Math.max(0, 14 - busy.length)).fill(null)).map((u) => ({ tip: u ? `${u.display_name}: ${u.actions_24h}` : "Nobody", dots: u ? Math.max(1, Math.round((u.actions_24h / top) * 3)) : 0 }))} />
      </DotStat>
    </div>
  );
}

// ---------------------------------------------------------------- cover, and what to do about it
function Cover({ week, now, busy, onAdd, onOpen }: { week: Week; now: { day: string; kind: Kind }; busy: boolean; onAdd: (c: Cell, id: number) => void; onOpen: (c: Cell) => void }) {
  const ahead = week.cells.filter((c) => rank(c) >= rank(now));
  const live = week.cells.filter((c) => rank(c) === rank(now));
  const on = live.reduce((s, c) => s + c.on.length, 0);
  const filled = ahead.reduce((s, c) => s + Math.min(c.need, c.on.length), 0), need = ahead.reduce((s, c) => s + c.need, 0);
  const full = week.people.filter((p) => p.hours >= week.week_hours).length;
  // The soonest gap that somebody rested can take. The server already sorted them: fewest hours first.
  const next = ahead.filter((c) => gap(c) && c.free.some((f) => !f.why)).sort((a, b) => rank(a).localeCompare(rank(b)) || gap(b) - gap(a))[0];
  const who = next && week.people.find((p) => p.id === next.free.find((f) => !f.why)!.id);
  return (
    <section className="tint tint-fill mb-5 flex flex-wrap items-center gap-x-8 gap-y-5 rounded-card p-5 shadow-card animate-rise">
      <AgentBall on={on} total={week.people.length} label={`${on} of ${week.people.length} people on shift now`} />
      {[
        { l: "Rest of this week", v: `${need ? Math.round((filled / need) * 100) : 0}%`, d: "of places filled", bars: need ? filled / need : 0, help: "Places filled, from the shift running now to Sunday night." },
        { l: "At full hours", v: String(full), d: `people at ${week.week_hours} h or more`, bars: full / Math.max(1, week.people.length), help: `HEAL asks twice before anyone is planned past ${week.week_hours} hours a week.` },
      ].map((x) => (
        <div key={x.l} className="flex items-center gap-3">
          <span aria-hidden className="flex h-14 w-7 flex-col-reverse justify-between">{Array.from({ length: 8 }, (_, i) => <span key={i} className="h-[3px] rounded-full" style={{ background: i < Math.round(x.bars * 8) ? "var(--v-a)" : "var(--v-hatch)" }} />)}</span>
          <div><h2 className="flex items-center gap-1 text-body font-medium text-muted">{x.l}<Info text={x.help} label={`About ${x.l}`} below /></h2>
            <p className="text-display-lg leading-9 font-bold tracking-[-0.04em] tnum"><CountText value={x.v} /></p><p className="text-caption text-ink-2">{x.d}</p></div>
        </div>
      ))}
      <div className="paper min-w-[17rem] flex-1 rounded-[16px] bg-surface p-3.5 shadow-card">
        {next && who ? (
          <>
            <p className="flex items-center gap-1 text-caption text-muted"><Icon name="lightbulb" size={15} className="text-primary" />Suggested cover · {when(next)}<Info label="How this is picked" below align="end" text="The soonest empty place, and the rested person in that team with the fewest hours this week. A rule, not AI. You decide." /></p>
            <div className="mt-2 flex items-center gap-3"><Avatar name={who.name} size={38} />
              <div className="min-w-0 flex-1"><p className="truncate font-semibold">{who.name}</p><p className="text-caption text-muted">{short(next.team)} {next.kind} · {who.hours} h this week</p></div></div>
            <div className="mt-3 flex gap-2"><Button size="sm" variant="primary" icon="add" disabled={busy} onClick={() => onAdd(next, who.id)}>Add to shift</Button><Button size="sm" onClick={() => onOpen(next)}>Others</Button></div>
          </>
        ) : <p className="flex items-center gap-2 font-semibold"><Icon name={ahead.some(gap) ? "person_off" : "check_circle"} size={20} className={ahead.some(gap) ? "text-t2" : "text-ok"} />{ahead.some(gap) ? "Nobody rested is free for the open shifts" : "Every shift is covered"}</p>}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------- the week as a table
function Head({ week, first }: { week: Week; first: string }) {
  return (
    <thead>
      <tr>
        <th rowSpan={2} scope="col" className="sticky left-0 z-10 bg-surface px-4 text-left text-caption font-semibold text-muted">{first}</th>
        {Array.from({ length: 7 }, (_, i) => isoDay(addDays(dateOf(week.start), i))).map((d) => (
          <th key={d} colSpan={2} scope="colgroup" className={cx("border-l border-line px-1 pt-2 text-center", d === today() && "rounded-t-[10px] bg-primary-soft")}>
            <span className={cx("block text-caption font-medium", d === today() ? "text-primary" : "text-muted")}>{dateOf(d).toLocaleDateString("en-GB", { weekday: "short" })}</span>
            <span className="block text-title font-bold tnum">{dateOf(d).getDate()}</span>
          </th>
        ))}
      </tr>
      <tr>
        {Array.from({ length: 14 }, (_, i) => { const d = isoDay(addDays(dateOf(week.start), Math.floor(i / 2))); return (
          <th key={i} scope="col" className={cx("pb-1.5 text-center text-muted", i % 2 === 0 && "border-l border-line", d === today() && "bg-primary-soft")}><Icon name={i % 2 ? "bedtime" : "light_mode"} size={16} /><span className="sr-only">{i % 2 ? "Night" : "Day"}</span></th>); })}
      </tr>
    </thead>
  );
}

function TeamGrid({ week, now, pick, onPick }: { week: Week; now: { day: string; kind: Kind }; pick: string | null; onPick: (c: Cell) => void }) {
  const box = useRef<HTMLDivElement>(null);
  // On a phone only two days fit, so the table opens at today rather than at Monday.
  useEffect(() => {
    const el = box.current, cell = el?.querySelector<HTMLElement>("[data-now]"), first = el?.querySelector<HTMLElement>("tbody th");
    if (el) el.scrollLeft = cell && first ? cell.offsetLeft - first.offsetWidth : 0;
  }, [week.start]);
  return (
    <div ref={box} className="relative overflow-x-auto scrollbar-thin">
      <table className="w-full min-w-[760px] border-separate border-spacing-0">
        <Head week={week} first="Team" />
        <tbody>
          {week.teams.map((t) => (
            <tr key={t}>
              <th scope="row" className="sticky left-0 z-10 border-t border-line bg-surface px-4 py-1.5 text-left font-semibold whitespace-nowrap"><span className="flex items-center gap-2"><Icon name={TEAM_ICON[t] ?? "group"} size={18} className="text-primary" />{short(t)}</span></th>
              {week.cells.filter((c) => c.team === t).map((c) => {
                const s = LOOK[state(c)], id = `${rank(c)}${c.team}`, past = rank(c) < rank(now);
                return (
                  <td key={id} data-now={c.day === now.day && c.kind === "day" ? "" : undefined} className={cx("border-t border-line p-0.5", c.kind === "day" && "border-l", c.day === today() && "bg-primary-soft/60")}>
                    <button onClick={() => onPick(c)} aria-label={`${t}, ${dayName(c.day)}, ${c.kind}: ${c.on.length} of ${c.need}. ${s.label}.`}
                      className={cx("fx-toggle grid h-11 w-full min-w-10 place-items-center rounded-[9px] text-body font-semibold tnum hover:ring-2 hover:ring-primary", s.cls, past && "opacity-55", pick === id && "ring-2 ring-primary", rank(c) === rank(now) && "ring-1 ring-primary")}>{c.on.length}/{c.need}</button>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const Mark = ({ kind }: { kind: Kind }) => <span className={cx("grid h-7 w-7 place-items-center rounded-[8px]", kind === "day" ? "bg-primary-soft text-primary" : "bg-[#22405f] text-white")}><Icon name={kind === "day" ? "light_mode" : "bedtime"} size={15} fill /></span>;

function PeopleGrid({ week, onPick }: { week: Week; onPick: (c: Cell) => void }) {
  const at = useMemo(() => { const m = new Map<string, Cell>(); for (const c of week.cells) for (const id of c.on) m.set(`${id}${c.day}`, c); return m; }, [week]);
  const days = Array.from({ length: 7 }, (_, i) => isoDay(addDays(dateOf(week.start), i)));
  return (
    <div className="max-h-[34rem] overflow-auto scrollbar-thin">
      <table className="w-full min-w-[620px] border-separate border-spacing-0">
        <thead><tr>
          <th scope="col" className="sticky top-0 left-0 z-20 bg-surface px-4 py-2 text-left text-caption font-semibold text-muted">Person</th>
          {days.map((d) => <th key={d} scope="col" className={cx("sticky top-0 z-10 px-1 py-2 text-center text-caption font-semibold", d === today() ? "bg-primary-soft text-primary" : "bg-surface text-muted")}>{dateOf(d).toLocaleDateString("en-GB", { weekday: "short", day: "numeric" })}</th>)}
          <th scope="col" className="sticky top-0 z-10 bg-surface px-4 py-2 text-right text-caption font-semibold text-muted">Hours</th>
        </tr></thead>
        <tbody>
          {week.teams.flatMap((t) => week.people.filter((p) => p.team === t).map((p, i) => (
            <tr key={p.id}>
              <th scope="row" className={cx("sticky left-0 z-10 border-t bg-surface px-4 py-1 text-left", i ? "border-line" : "border-line-strong")}><span className="flex items-center gap-2"><Avatar name={p.name} size={26} /><span className="max-w-44 truncate text-body font-medium">{p.name}</span></span></th>
              {days.map((d) => { const c = at.get(`${p.id}${d}`); return (
                <td key={d} className={cx("border-t p-0.5 text-center", i ? "border-line" : "border-line-strong", d === today() && "bg-primary-soft/60")}>
                  {c && <button onClick={() => onPick(c)} aria-label={`${p.name}, ${dayName(d)}, ${c.kind}`} className="inline-grid place-items-center rounded-[8px] coarse:min-h-11 coarse:min-w-11 hover:ring-2 hover:ring-primary"><Mark kind={c.kind} /></button>}
                </td>); })}
              <td className={cx("border-t px-4 text-right", i ? "border-line" : "border-line-strong")}><Hours h={p.hours} max={week.week_hours} /></td>
            </tr>
          )))}
        </tbody>
      </table>
    </div>
  );
}
const Hours = ({ h, max }: { h: number; max: number }) => (
  <span className="inline-flex items-center gap-2"><span aria-hidden className="h-1.5 w-14 overflow-hidden rounded-full bg-[var(--v-track)]"><span className="block h-full rounded-full" style={{ width: `${Math.min(1, h / max) * 100}%`, background: h > max ? "var(--c-critical)" : "var(--v-a)" }} /></span>
    <span className={cx("w-8 text-right text-caption font-semibold tnum", h > max && "text-critical")}>{h} h</span></span>
);

// ---------------------------------------------------------------- one square, opened
function CellPanel({ c, week, busy, error, onAdd, onRemove, onNeed }: { c: Cell; week: Week; busy: boolean; error: string | null; onAdd: (id: number, over: boolean) => void; onRemove: (id: number) => void; onNeed: (n: number) => void }) {
  const [ask, setAsk] = useState<number | null>(null);
  const person = (id: number) => week.people.find((p) => p.id === id)!;
  const s = state(c);
  return (
    <div className="space-y-4">
      <div className="rounded-card bg-surface p-4 shadow-card">
        <HalfGauge value={c.need ? Math.min(1, c.on.length / c.need) : 1} big={`${c.on.length}/${c.need}`} small={LOOK[s].label} tone={s === "short" ? "critical" : s === "near" ? "warn" : undefined} />
        <div className="mt-3 flex items-center justify-between gap-3">
          <span className="flex items-center gap-1 font-medium">People needed<Info label="About this number" text={`For every ${c.kind} shift of this team, not only this one.`} /></span>
          <span className="flex items-center gap-1">
            <button aria-label="One fewer" disabled={busy || c.need < 1} onClick={() => onNeed(c.need - 1)} className="fx-icon grid h-9 w-9 coarse:h-11 coarse:w-11 place-items-center rounded-full bg-well disabled:opacity-40"><Icon name="remove" size={18} /></button>
            <b className="w-8 text-center text-title tnum">{c.need}</b>
            <button aria-label="One more" disabled={busy} onClick={() => onNeed(c.need + 1)} className="fx-icon grid h-9 w-9 coarse:h-11 coarse:w-11 place-items-center rounded-full bg-well disabled:opacity-40"><Icon name="add" size={18} /></button>
          </span>
        </div>
      </div>
      {error && <ErrorNote error={error} />}
      <section className="rounded-card bg-surface p-2 shadow-card">
        <h3 className="px-2 py-1.5 text-caption font-semibold uppercase tracking-[0.06em] text-muted">On this shift</h3>
        {!c.on.length && <p className="px-2 pb-2 text-muted">Nobody yet.</p>}
        <ul>{c.on.map(person).map((p) => (
          <li key={p.id} className="flex items-center gap-3 px-2 py-1.5"><Avatar name={p.name} size={34} /><span className="min-w-0 flex-1 truncate font-semibold">{p.name}</span><Hours h={p.hours} max={week.week_hours} />
            <button aria-label={`Take ${p.name} off this shift`} title="Take off" disabled={busy} onClick={() => onRemove(p.id)} className="fx-icon grid h-9 w-9 coarse:h-11 coarse:w-11 place-items-center rounded-full text-muted hover:bg-critical-bg hover:text-critical"><Icon name="close" size={18} /></button></li>
        ))}</ul>
      </section>
      <section className="rounded-card bg-surface p-2 shadow-card">
        <h3 className="px-2 py-1.5 text-caption font-semibold uppercase tracking-[0.06em] text-muted">Can be added</h3>
        <ul>{c.free.map((f) => { const p = person(f.id); return (
          <li key={f.id} className="flex items-center gap-3 px-2 py-1.5">
            <span className={cx(f.why && !f.may && "opacity-50")}><Avatar name={p.name} size={34} /></span>
            <span className="min-w-0 flex-1"><span className={cx("block truncate font-semibold", f.why && !f.may && "text-muted")}>{p.name}</span><span className={cx("block text-caption", f.why && f.may ? "text-t2" : "text-muted")}>{f.why ?? `${p.hours} h this week`}</span></span>
            {!f.why ? <Button size="sm" icon="add" disabled={busy} onClick={() => onAdd(f.id, false)}>Add</Button>
              : f.may && (ask === f.id ? <Button size="sm" variant="primary" disabled={busy} onClick={() => { setAsk(null); onAdd(f.id, true); }}>Yes, past {week.week_hours} h</Button>
                : <Button size="sm" variant="ghost" disabled={busy} onClick={() => setAsk(f.id)}>Add anyway</Button>)}
          </li>); })}</ul>
      </section>
    </div>
  );
}

// ---------------------------------------------------------------- alerts
function StaffAlerts({ week, stats, now, onOpen, onAccounts, onLog }: { week: Week | null; stats: StaffStats | null; now: { day: string; kind: Kind }; onOpen: (c: Cell) => void; onAccounts: () => void; onLog: () => void }) {
  const gaps = (week?.cells ?? []).filter((c) => rank(c) >= rank(now) && gap(c)).sort((a, b) => rank(a).localeCompare(rank(b)));
  const list = gaps.map((c) => ({ id: rank(c) + c.team, tone: state(c) === "short" ? "critical" as const : "warn" as const, icon: LOOK[state(c)].icon, title: `${short(c.team)} · ${when(c)}`, body: `${gap(c)} ${gap(c) === 1 ? "person" : "people"} short`, act: "Fill", run: () => onOpen(c) }))
    .sort((a, b) => Number(b.tone === "critical") - Number(a.tone === "critical")).slice(0, 4);
  const t = stats?.totals;
  const notes = [
    !!t?.never_signed_in && { id: "never", tone: "info" as const, icon: "person_off", title: "Never signed in", body: `${t.never_signed_in} accounts`, act: "Accounts", run: onAccounts },
    !!t?.password_views_7d && { id: "pw", tone: "info" as const, icon: "key", title: "Passwords viewed", body: `${t.password_views_7d} in 7 days`, act: "Audit log", run: onLog },
  ].filter((x) => !!x);
  const LOOKS = { critical: ["bg-critical-bg", "bg-critical text-surface", "text-critical"], warn: ["bg-t2-bg", "bg-t2 text-surface", "text-t2"], info: ["bg-t1-bg", "bg-t1 text-surface", "text-t1"] };
  return (
    <Card title="Staffing alerts" bodyClass="px-3 pb-3 pt-1" action={gaps.length > 4 ? <span className="text-caption text-muted">{gaps.length} open</span> : undefined}>
      <Tips><ul className="space-y-2">
        {week && !gaps.length && <li className="flex items-center gap-3 rounded-[14px] bg-ok-bg p-3 font-semibold text-ok"><Icon name="check_circle" size={22} fill />Every shift is covered</li>}
        {[...list, ...notes].map((x) => { const [bg, tile, ink] = LOOKS[x.tone]; return (
          <li key={x.id} className={cx("flex items-center gap-3 rounded-[14px] p-3", bg)}>
            <span className={cx("grid h-10 w-10 shrink-0 place-items-center rounded-[11px]", tile)}><Icon name={x.icon} size={21} fill /></span>
            <span className="min-w-0 flex-1"><span className="block font-semibold">{x.title}</span><span className={cx("block text-caption font-medium", ink)}>{x.body}</span></span>
            <Button size="sm" onClick={x.run}>{x.act}</Button>
          </li>); })}
      </ul></Tips>
    </Card>
  );
}
