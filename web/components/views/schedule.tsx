"use client";
// The Task List by time. Planner: one day by the hour; drag a task onto a time. Calendar: the month, with the picked
// day's schedule beside it. Both read and set the task's due time, so a change here shows in every other list.
import { useEffect, useRef, useState } from "react";
import { clock } from "@/lib/format";
import { addDays, atMinute, dueOf, lanes, longDay, minuteOf, nextFree, onDay, overdue, prio, sameDay, startOfDay, weekStart } from "@/lib/schedule";
import type { Task } from "@/lib/types";
import { Button, cx, Icon } from "../ui";

const DOT = { stat: "bg-sys-red", urgent: "bg-sys-orange", routine: "bg-line-strong" } as const;
const mark = (t: Task) => (t.status === "done" ? "bg-ok" : DOT[prio(t)]);
const at = (d: Date) => clock(d.toISOString());

export interface Schedule {
  tasks: Task[]; day: Date; setDay: (d: Date) => void; sel: number | null; pick: (id: number) => void;
  /** Set the due time. Only offered for tasks this person may change. */
  move: (t: Task, to: Date) => void; canMove: (t: Task) => boolean; name: (t: Task) => string | undefined;
  /** The task being dragged and where in its block it was grabbed. Shared by the day, the month and the side list. */
  drag: { t: Task; grab: number } | null; setDrag: (d: { t: Task; grab: number } | null) => void;
}

function dragProps(s: Schedule, t: Task, block = false) {
  if (!s.canMove(t) || t.status === "done") return {};
  return {
    draggable: true,
    onDragStart: (e: React.DragEvent<HTMLElement>) => {
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("text/plain", t.title);
      s.setDrag({ t, grab: block ? e.clientY - e.currentTarget.getBoundingClientRect().top : 0 });
    },
    onDragEnd: () => s.setDrag(null),
  };
}

function StepNav({ unit, label, onPrev, onNext, onToday, atToday }: {
  unit: string; label: string; onPrev: () => void; onNext: () => void; onToday: () => void; atToday: boolean;
}) {
  const arrow = "fx-icon grid h-8 w-8 shrink-0 place-items-center rounded-full text-muted hover:bg-well hover:text-ink";
  return (
    <div className="flex items-center gap-1 px-2 pt-2.5 pb-2">
      <button aria-label={`Previous ${unit}`} onClick={onPrev} className={arrow}><Icon name="chevron_left" size={20} /></button>
      <button aria-label={`Next ${unit}`} onClick={onNext} className={arrow}><Icon name="chevron_right" size={20} /></button>
      <h2 aria-live="polite" className="ml-1 min-w-0 flex-1 truncate text-title font-semibold tracking-[-0.01em]">{label}</h2>
      {!atToday && <Button size="sm" variant="ghost" onClick={onToday}>Today</Button>}
    </div>
  );
}

// ---------------------------------------------------------------- planner: one day by the hour
const HOUR = 60; // px, so a pixel is a minute
const BLOCK = 40; // a due time is a moment; its block is this tall so it stays readable

export function Planner(s: Schedule) {
  const { tasks, day, setDay, drag, setDrag, canMove } = s;
  const now = new Date();
  const today = sameDay(day, now);
  const scroller = useRef<HTMLDivElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const [drop, setDrop] = useState<number | null>(null);
  const due = onDay(tasks, day);
  const blocks = lanes(due.map((t) => { const from = Math.min(1440 - BLOCK, minuteOf(dueOf(t)!)); return { t, from, to: from + BLOCK }; }));

  // Open at the time that matters: now, else the first task, else the start of the morning.
  const first = due.length ? minuteOf(dueOf(due[0])!) : 8 * 60;
  useEffect(() => { scroller.current?.scrollTo({ top: Math.max(0, (today ? minuteOf(new Date()) : first) - HOUR) }); }, [+day]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!drag) setDrop(null); }, [drag]);

  const minuteAt = (y: number) => Math.min(1440 - 15, Math.max(0, Math.round((y - grid.current!.getBoundingClientRect().top - (drag?.grab ?? 0)) / 15) * 15));

  return (
    <div className="overflow-hidden rounded-card bg-surface shadow-card">
      <StepNav unit="day" label={longDay(day)} atToday={today} onToday={() => setDay(startOfDay(now))}
        onPrev={() => setDay(addDays(day, -1))} onNext={() => setDay(addDays(day, 1))} />
      <div className="grid grid-cols-7 gap-1 border-b border-line px-2 pb-2.5">
        {Array.from({ length: 7 }, (_, i) => addDays(weekStart(day), i)).map((d) => {
          const n = onDay(tasks, d).length;
          const on = sameDay(d, day);
          return (
            <button key={+d} onClick={() => setDay(d)} aria-pressed={on} aria-label={`${longDay(d)}, ${n} scheduled`}
              className={cx("fx-toggle rounded-[10px] py-1.5 text-center", on ? "bg-primary text-on-primary" : "hover:bg-well")}>
              <span className={cx("block text-[11px] font-medium", !on && "text-muted")}>{d.toLocaleDateString("en-GB", { weekday: "short" })}</span>
              <span className={cx("block text-[15px] font-semibold tnum", !on && sameDay(d, now) && "text-primary")}>{d.getDate()}</span>
              <span className={cx("block text-[11px] leading-4 tnum", !on && "text-muted")}>{n || "–"}</span>
            </button>
          );
        })}
      </div>
      <div ref={scroller} className="h-[min(60dvh,620px)] overflow-y-auto scrollbar-thin">
        <div ref={grid} className="relative" style={{ height: 24 * HOUR }}
          onDragOver={(e) => { if (drag) { e.preventDefault(); setDrop(minuteAt(e.clientY)); } }}
          onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDrop(null); }}
          onDrop={(e) => { if (!drag) return; e.preventDefault(); s.move(drag.t, atMinute(day, minuteAt(e.clientY))); setDrag(null); }}>
          {Array.from({ length: 24 }, (_, h) => (
            <div key={h} className="pointer-events-none absolute inset-x-0 border-t border-line/70 first:border-0" style={{ top: h * HOUR, height: HOUR }}>
              <span className="absolute top-1 left-3 text-[11px] text-muted tnum">{String(h).padStart(2, "0")}:00</span>
            </div>
          ))}
          {today && (
            <div aria-hidden className="pointer-events-none absolute right-0 left-13 flex items-center" style={{ top: minuteOf(now) - 4 }}>
              <span className="h-2 w-2 rounded-full bg-sys-red" /><span className="h-px flex-1 bg-sys-red" />
            </div>
          )}
          <div className="absolute inset-y-0 right-2 left-15">
            {blocks.map(({ t, from, lane, of }) => (
              <button key={t.id} {...dragProps(s, t, true)} onClick={() => s.pick(t.id)} title={`${at(dueOf(t)!)} ${t.title}`} aria-pressed={s.sel === t.id}
                style={{ top: from + 1, height: BLOCK - 2, left: `${(lane / of) * 100}%`, width: `calc(${100 / of}% - 4px)` }}
                className={cx("absolute flex overflow-hidden rounded-[8px] text-left", t.status === "in_progress" ? "bg-primary-soft" : "bg-well",
                  s.sel === t.id && "ring-2 ring-primary/35", drag?.t.id === t.id && "opacity-40", canMove(t) && t.status !== "done" && "cursor-grab active:cursor-grabbing")}>
                <span aria-hidden className={cx("w-[3px] shrink-0", mark(t))} />
                <span className="min-w-0 flex-1 px-2 py-0.5">
                  <span className={cx("block truncate text-[13px] leading-[18px] font-medium", t.status === "done" ? "text-muted line-through" : "text-ink")}>{t.title}</span>
                  <span className="block truncate text-[11.5px] leading-4 text-muted">
                    <span className={cx("tnum", overdue(t) && "font-semibold text-critical")}>{at(dueOf(t)!)}{overdue(t) && " Overdue"}</span>{s.name(t) && ` · ${s.name(t)}`}
                  </span>
                </span>
              </button>
            ))}
            {drag && drop != null && (
              <div className="pointer-events-none absolute inset-x-0 rounded-[8px] border-2 border-dashed border-primary bg-primary/10 px-2 pt-1 text-[12px] font-semibold text-primary tnum"
                style={{ top: drop, height: BLOCK }}>{at(atMinute(day, drop))}</div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/** Beside the planner: what still needs a time, late work first. */
export function Unscheduled(s: Schedule) {
  const now = new Date();
  const rank = { stat: 0, urgent: 1, routine: 2 } as const;
  const open = s.tasks.filter((t) => t.status !== "done").sort((a, b) => rank[prio(a)] - rank[prio(b)] || a.id - b.id);
  const late = open.filter(overdue).sort((a, b) => +dueOf(a)! - +dueOf(b)!);
  const none = open.filter((t) => !dueOf(t));
  const past = s.day < startOfDay(now);
  const free = nextFree(s.tasks.filter(s.canMove), s.day);
  const row = (t: Task) => {
    const can = s.canMove(t);
    return (
      <li key={t.id} {...dragProps(s, t)} className={cx("flex items-center gap-2.5 border-b border-line/70 px-3.5 py-2 last:border-0", can && "cursor-grab active:cursor-grabbing")}>
        <span className={cx("h-2 w-2 shrink-0 rounded-full", mark(t))} title={prio(t)} />
        <button onClick={() => s.pick(t.id)} className="min-w-0 flex-1 text-left">
          <span className="block truncate text-[13px] font-medium hover:text-primary">{t.title}</span>
          <span className="block truncate text-[12px] text-muted">
            {[dueOf(t) && `Due ${sameDay(dueOf(t)!, now) ? at(dueOf(t)!) : dueOf(t)!.toLocaleDateString("en-GB", { day: "numeric", month: "short" })}`, s.name(t) ?? "No patient", t.status === "blocked" && "Waiting"].filter(Boolean).join(" · ")}
          </span>
        </button>
        {can && !past && <Button size="sm" icon="add" onClick={() => s.move(t, free)} aria-label={`Schedule ${t.title} at ${at(free)}`}>{at(free)}</Button>}
      </li>
    );
  };
  const head = "mb-1.5 flex items-center gap-1.5 px-1 text-[12px] font-semibold";
  return (
    <div className="space-y-4">
      {late.length > 0 && (
        <section>
          <h2 className={cx(head, "text-critical")}><Icon name="event_busy" size={16} />Overdue<span className="tnum">{late.length}</span></h2>
          <ul className="max-h-[32dvh] overflow-y-auto rounded-card bg-surface shadow-card scrollbar-thin">{late.map(row)}</ul>
        </section>
      )}
      <section>
        <h2 className={cx(head, "text-ink-2")}><Icon name="inbox" size={16} className="text-muted" />No time yet<span className="text-muted tnum">{none.length}</span></h2>
        {none.length ? <ul className="max-h-[50dvh] overflow-y-auto rounded-card bg-surface shadow-card scrollbar-thin">{none.map(row)}</ul>
          : <p className="rounded-card bg-surface px-3.5 py-3 text-[13px] text-muted shadow-card">Every open task has a time.</p>}
        {none.length > 0 && (
          <p className="mt-2 px-1 text-[12px] text-muted">
            {none.some(s.canMove) ? "Drag a task onto the day, or press its time to use the next free slot." : "These belong to other teams, so only they can set a time."}
          </p>
        )}
      </section>
    </div>
  );
}

// ---------------------------------------------------------------- calendar: the month
export function Calendar(s: Schedule) {
  const { tasks, day, setDay, drag, setDrag } = s;
  const now = new Date();
  const [over, setOver] = useState<number | null>(null);
  useEffect(() => { if (!drag) setOver(null); }, [drag]);
  const first = new Date(day.getFullYear(), day.getMonth(), 1);
  const lead = (first.getDay() + 6) % 7;
  const cells = Math.ceil((lead + new Date(day.getFullYear(), day.getMonth() + 1, 0).getDate()) / 7) * 7;
  const days = Array.from({ length: cells }, (_, i) => addDays(first, i - lead));
  const month = (n: number) => setDay(new Date(day.getFullYear(), day.getMonth() + n, 1));

  return (
    <div className="@container overflow-hidden rounded-card bg-surface shadow-card">
      <StepNav unit="month" label={day.toLocaleDateString("en-GB", { month: "long", year: "numeric" })} atToday={sameDay(day, now)}
        onToday={() => setDay(startOfDay(now))} onPrev={() => month(-1)} onNext={() => month(1)} />
      <div className="grid grid-cols-7 border-b border-line text-[11px] font-semibold text-muted">
        {days.slice(0, 7).map((d) => <span key={+d} className="px-2 pb-1.5">{d.toLocaleDateString("en-GB", { weekday: "short" })}</span>)}
      </div>
      <div className="grid grid-cols-7">
        {days.map((d, i) => {
          const due = onDay(tasks, d);
          const on = sameDay(d, day);
          return (
            <div key={+d} onClick={() => setDay(d)}
              onDragOver={(e) => { if (drag) { e.preventDefault(); setOver(+d); } }}
              onDrop={(e) => {
                if (!drag) return;
                e.preventDefault();
                const was = dueOf(drag.t);
                if (!was || !sameDay(was, d)) s.move(drag.t, was ? atMinute(d, minuteOf(was)) : nextFree(tasks.filter(s.canMove), d));
                setDrag(null);
              }}
              className={cx("min-h-14 min-w-0 cursor-pointer border-line/70 p-1 transition-colors @lg:min-h-24", i % 7 !== 6 && "border-r", i < cells - 7 && "border-b",
                drag && over === +d ? "bg-primary/15" : on ? "bg-primary-soft" : "hover:bg-canvas")}>
              <button aria-pressed={on} aria-label={`${longDay(d)}, ${due.length} scheduled`}
                className={cx("grid h-6 min-w-6 place-items-center rounded-full px-1 text-[12.5px] font-semibold tnum",
                  sameDay(d, now) ? "bg-primary text-on-primary" : d.getMonth() === day.getMonth() ? "text-ink" : "text-faint")}>{d.getDate()}</button>
              <div className="mt-0.5 hidden @lg:block">
                {due.slice(0, 3).map((t) => (
                  <button key={t.id} {...dragProps(s, t)} title={`${at(dueOf(t)!)} ${t.title}`} onClick={(e) => { e.stopPropagation(); setDay(d); s.pick(t.id); }}
                    className="flex w-full items-center gap-1 rounded-[5px] px-1 text-left text-[11.5px] leading-[18px] hover:bg-ink/6">
                    <span className={cx("h-1.5 w-1.5 shrink-0 rounded-full", mark(t))} />
                    <span className={cx("truncate", t.status === "done" ? "text-muted line-through" : overdue(t) ? "text-critical" : "text-ink-2")}>{t.title}</span>
                  </button>
                ))}
                {due.length > 3 && <span className="block px-1 text-[11px] text-muted">{due.length - 3} more</span>}
              </div>
              {due.length > 0 && <span className="block text-center text-[11px] font-semibold text-primary tnum @lg:hidden">{due.length}</span>}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** Beside the calendar: the picked day in order. */
export function DayAgenda({ openDay, ...s }: Schedule & { openDay: () => void }) {
  const due = onDay(s.tasks, s.day);
  const none = s.tasks.filter((t) => t.status !== "done" && !dueOf(t)).length;
  return (
    <section className="overflow-hidden rounded-card bg-surface shadow-card">
      <header className="flex items-center justify-between gap-2 px-3.5 pt-3 pb-1.5">
        <h2 className="min-w-0 truncate text-title font-semibold tracking-[-0.01em]">{sameDay(s.day, new Date()) ? "Today’s schedule" : longDay(s.day)}</h2>
        <Button size="sm" variant="ghost" onClick={openDay}>Open day</Button>
      </header>
      {due.length ? (
        <ol className="pb-1.5">
          {due.map((t) => (
            <li key={t.id}>
              <button onClick={() => s.pick(t.id)} className="flex w-full gap-3 px-3.5 py-2 text-left hover:bg-canvas">
                <span className={cx("w-10 shrink-0 pt-px text-[12.5px] tnum", overdue(t) ? "font-semibold text-critical" : "text-muted")}>{at(dueOf(t)!)}</span>
                <span aria-hidden className={cx("w-[3px] shrink-0 rounded-full", mark(t))} />
                <span className="min-w-0 flex-1">
                  <span className={cx("block text-[13.5px] leading-5 font-medium", t.status === "done" && "text-muted line-through")}>{t.title}</span>
                  <span className="block truncate text-[12px] text-muted">
                    {[s.name(t) ?? "No patient", t.status === "done" ? "Done" : overdue(t) ? "Overdue" : t.status === "in_progress" ? "In progress" : t.status === "blocked" ? "Waiting" : null].filter(Boolean).join(" · ")}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ol>
      ) : <p className="px-3.5 pb-3.5 text-[13px] text-muted">Nothing scheduled for this day.</p>}
      {none > 0 && (
        <button onClick={openDay} className="flex w-full items-center gap-2 border-t border-line px-3.5 py-2.5 text-left text-[12.5px] text-muted hover:text-ink">
          <Icon name="inbox" size={16} /><span className="flex-1">{none} {none === 1 ? "task has" : "tasks have"} no time yet</span><Icon name="chevron_right" size={16} />
        </button>
      )}
    </section>
  );
}
