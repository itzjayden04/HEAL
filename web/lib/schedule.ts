// Dates and layout for the Task List's Planner and Calendar. A task is on the schedule when it has a due time.
// Everything is in the reader's own time zone.
import type { Task } from "./types";

export type Prio = "routine" | "urgent" | "stat";

/** The priority a screen may rely on. Every caller indexes a three-key record with this, so an unknown value
 *  used to throw and take the whole app down with it: the server's vocabulary and the screen's labels have
 *  drifted apart before ("now" is this app's own *label* for "stat"), and nothing narrowed the value in between.
 *  It is narrowed here, once, where the record enters the client, so no screen can be handed a key it lacks.
 *  Anything unrecognised reads as routine, which is the safe way to be wrong: it under-states urgency on a
 *  screen rather than hiding the task altogether. */
const PRIO_ALIAS: Record<string, Prio> = {
  now: "stat", immediate: "stat", emergency: "stat", asap: "stat",
  high: "urgent", soon: "urgent",
  normal: "routine", standard: "routine", low: "routine",
};
export const prio = (t: Task): Prio => {
  const raw = String(t.payload?.priority ?? "").trim().toLowerCase();
  if (raw === "routine" || raw === "urgent" || raw === "stat") return raw;
  return PRIO_ALIAS[raw] ?? "routine";
};
export const dueOf = (t: Task) => (t.payload?.due_at ? new Date(t.payload.due_at) : null);
export const overdue = (t: Task) => { const d = dueOf(t); return !!d && t.status !== "done" && d < new Date(); };

export const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
export const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
export const sameDay = (a: Date, b: Date) => +startOfDay(a) === +startOfDay(b);
/** The Monday on or before a day. */
export const weekStart = (d: Date) => addDays(d, -((d.getDay() + 6) % 7));
export const atMinute = (day: Date, minute: number) => new Date(day.getFullYear(), day.getMonth(), day.getDate(), 0, minute);
export const minuteOf = (d: Date) => d.getHours() * 60 + d.getMinutes();
export const longDay = (d: Date) => d.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });

/** Tasks due on a day, earliest first. */
export const onDay = (tasks: Task[], day: Date) =>
  tasks.filter((t) => { const d = dueOf(t); return d && sameDay(d, day); }).sort((a, b) => +dueOf(a)! - +dueOf(b)! || a.id - b.id);

/** The next quarter hour on a day with no other open task in the half hour after it: from now today, from 08:00 on
 *  other days. The last quarter hour of the day is the limit, however full it is. */
export function nextFree(tasks: Task[], day: Date, now = new Date()) {
  const busy = tasks.filter((t) => t.status !== "done").map((t) => dueOf(t)).filter((d) => d !== null && sameDay(d, day)).map((d) => minuteOf(d!));
  const last = 24 * 60 - 15;
  let at = Math.min(last, sameDay(day, now) ? Math.ceil((minuteOf(now) + 1) / 15) * 15 : 8 * 60);
  while (at < last && busy.some((b) => Math.abs(b - at) < 30)) at += 15;
  return atMinute(day, at);
}

/** Side-by-side columns for tasks whose blocks overlap, so none hides another. */
export function lanes<T extends { from: number; to: number }>(items: T[]): (T & { lane: number; of: number })[] {
  const out: (T & { lane: number; of: number })[] = [];
  let group: (T & { lane: number; of: number })[] = [];
  let ends: number[] = [];
  const close = () => { for (const g of group) g.of = ends.length; out.push(...group); group = []; ends = []; };
  for (const it of [...items].sort((a, b) => a.from - b.from)) {
    if (group.length && ends.every((e) => e <= it.from)) close();
    let lane = ends.findIndex((e) => e <= it.from);
    if (lane < 0) lane = ends.length;
    ends[lane] = it.to;
    group.push({ ...it, lane, of: 1 });
  }
  close();
  return out;
}
