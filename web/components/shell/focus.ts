"use client";
// What the dynamic island tracks for each role. Every role sees live progress on the work it is responsible for:
// a triage nurse sees the queue being triaged, a pharmacist sees orders being verified, a surgeon sees the theatre
// list, the administrator sees staff. "Now" is the job you have started; rings are the shift at a glance.
import { useEffect, useRef } from "react";
import { doseWasGiven, waitingForPharmacy } from "@/lib/dose";
import { duration, minutesSince } from "@/lib/format";
import type { Heal } from "@/lib/store";
import type { StaffStats, Task } from "@/lib/types";
import { useEscape } from "../overlay";
import { teamJobs } from "./Panel";

// ---------------------------------------------------------------- sign-off queue keyboard
/*
 * The keys that move a signature along. HEAL used to bind its only shortcuts to search and to docking panels, and
 * a physician working through a queue of pending medicines had no key to move to the next one, open it, or back
 * out. These four do that work, and this file holds the contract so the queue (components/clinical.tsx) and the
 * Help sheet (components/shell/Help.tsx) cannot drift apart on what the keys mean.
 */
export type QueueIntent = "next" | "prev" | "open" | "back";

/** The list the Help sheet prints. Keep it and `queueIntent` in step. */
export const QUEUE_SHORTCUTS: [string, string][] = [
  ["J", "Next item in the sign-off queue"],
  ["K", "Previous item"],
  ["Enter", "Open the confirm strip on this item"],
  ["Esc", "Back out without signing"],
];

const typingIn = (el: EventTarget | null) => {
  const t = el as HTMLElement | null;
  return !!t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable);
};

/** The intent a keypress carries, or null. Escape is not read here: it goes through `useEscape`, which knows
 *  whether a sheet or menu is open on top of the queue. */
export function queueIntent(e: KeyboardEvent): Exclude<QueueIntent, "back"> | null {
  if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || typingIn(e.target)) return null;
  if (e.key === "j" || e.key === "J" || e.key === "ArrowDown") return "next";
  if (e.key === "k" || e.key === "K" || e.key === "ArrowUp") return "prev";
  if (e.key === "Enter") return "open";
  return null;
}

/**
 * Wire the four keys to a sign-off queue. Call it from the component that owns the queue.
 *
 *   useQueueKeys(isTheQueueOnScreen, (what) => { ... });
 *
 * `run` is called with "next" / "prev" to move the selection, "open" to open the confirm strip on the selected
 * item, and "back" to close the strip without signing. Pass `enabled` false while the queue is not the thing the
 * person is working in (another page, a patient sheet over it), so the keys stay free for that screen.
 * Escape is layered: a menu, picker or sheet above the queue takes it first, and "back" never fires through one.
 * Two-stage signing is the queue's business, not this file's: "open" means "show me the confirmation", never
 * "sign it". Nothing here signs anything.
 */
export function useQueueKeys(enabled: boolean, run: (what: QueueIntent) => void) {
  const latest = useRef(run);
  useEffect(() => { latest.current = run; });
  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      const what = queueIntent(e);
      if (!what) return;
      e.preventDefault();
      latest.current(what);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [enabled]);
  useEscape(() => latest.current("back"), enabled);
}

export interface Gauge { key: string; label: string; value: number; text: string; color: string; icon: string; go?: string }
export interface Live { icon: string; text: string; tone: string; pulse?: boolean; go?: string; param?: string | number }
export interface NowJob { task: Task; since: string; patient?: string }
export interface Focus { title: string; gauges: Gauge[]; live: Live[]; now: NowJob[] }

const C = { red: "var(--c-red)", orange: "var(--c-orange)", green: "var(--c-green)", blue: "var(--c-blue)", purple: "var(--c-purple)", teal: "var(--c-teal)", indigo: "var(--c-indigo)" };
const ratio = (a: number, b: number) => (b ? a / b : 1);
const plural = (n: number, w: string) => `${n} ${n === 1 ? w : w === "person" ? "people" : w === "study" ? "studies" : `${w}s`}`;

const THEATRE = new Set(["surgeon", "orthopaedic", "ot_nurse", "anaesthetist", "cssd"]);
const IMAGING = new Set(["radiologist", "radiographer"]);
const LABS = new Set(["lab_tech", "pathologist", "blood_bank"]);
const BEDS = new Set(["bed_manager", "housekeeping", "nurse_manager"]);
const BIRTH = new Set(["midwife", "obstetrician"]);

/**
 * The doses one nurse role has to give. `held` waits for a pharmacist to verify the order or on earlier work, so
 * it is not work this nurse can do yet; `due` is what they can give now. Both are open, neither is "given".
 * "Given" and "pharmacy checked it" come from lib/dose, the same tests the task list and the order card use, so
 * no screen reads a closed task as a dose that went in: "Not given" closes a task too.
 */
function doses(h: Heal, forRole: string) {
  // A dose closed because its order was cancelled was never meant to be given, so it counts neither way.
  const all = h.tasks.filter((t) => t.title.startsWith("Give ") && t.assigned_role === forRole && !t.payload?.not_needed);
  const open = all.filter((t) => t.status !== "done");
  // Older tasks sit at "pending" until a pharmacist verifies the order, so the status alone is not the lock.
  const pharmacy = open.filter(waitingForPharmacy);
  const held = open.filter((t) => t.status === "blocked" || waitingForPharmacy(t));
  return { all, open, pharmacy, held, due: open.filter((t) => !held.includes(t)), given: all.filter(doseWasGiven) };
}
const ICU = new Set(["intensivist", "icu_nurse"]);

export function focusFor(h: Heal, shift: { progress: number; done: number; total: number }, staff?: StaffStats | null): Focus {
  const role = h.role;
  const dept = h.manifest?.department;
  const allTeam = h.tasks.filter((t) => t.department === dept || t.assigned_role === role);
  const open = teamJobs(h.tasks, dept, role);
  const urgent = open.filter((t) => t.payload?.priority && t.payload.priority !== "routine");
  const now: NowJob[] = allTeam.filter((t) => t.status === "in_progress").map((t) => {
    const enc = h.encounters.find((e) => e.id === t.encounter_id);
    return { task: t, since: t.updated_at ?? t.created_at ?? new Date().toISOString(), patient: enc ? h.patient(enc.patient_id)?.full_name : undefined };
  });
  const mineAll = h.approvals.filter((a) => a.required_role === role);
  const signGauge: Gauge = { key: "sign", label: "Signed", value: ratio(mineAll.length - h.pending.length, mineAll.length), text: `${h.pending.length} left`, color: C.orange, icon: "front_hand", go: "approvals" };
  const jobsGauge: Gauge = { key: "jobs", label: "Team jobs", value: ratio(allTeam.filter((t) => t.status === "done").length, allTeam.length), text: `${open.length} open`, color: C.blue, icon: "checklist", go: "tasks" };
  const shiftGauge: Gauge = { key: "shift", label: "Shift list", value: shift.progress, text: `${shift.done} of ${shift.total}`, color: C.green, icon: "fact_check", go: "home" };
  const beds = h.beds.filter((b) => b.ward !== "ED Cubicles");
  const free = beds.filter((b) => b.status === "free").length;
  const cleaning = beds.filter((b) => b.status === "cleaning").length;
  const bedGauge: Gauge = { key: "beds", label: "Beds free", value: ratio(free, beds.length), text: `${free} of ${beds.length}`, color: C.teal, icon: "bed", go: "beds" };
  const ed = h.encounters.filter((e) => e.department === "ed");
  const untriaged = ed.filter((e) => !e.triage_level);
  const longest = untriaged.length ? Math.max(...untriaged.map((e) => minutesSince(e.arrived_at))) : 0;

  const live: Live[] = [];
  const blocks = h.approvals.filter((a) => a.status === "pending" && a.payload?.contraindicated);
  if (blocks.length && (role === "pharmacist" || role.endsWith("physician") || role === "admin"))
    live.push({ icon: "gpp_bad", text: blocks.length === 1 ? `Unsafe medicine blocked: ${blocks[0].payload.drug}` : `${blocks.length} safety blocks`, tone: C.red, pulse: true, go: "approvals", param: blocks[0].id });
  for (const n of now.slice(0, 2)) live.push({ icon: "play_circle", text: `${n.task.title} · ${duration(minutesSince(n.since))}`, tone: C.green, go: "tasks" });
  if (urgent.length) live.push({ icon: "priority_high", text: `${plural(urgent.length, "urgent job")} for your team`, tone: C.red, go: "tasks" });

  let title = "Your shift";
  let gauges: Gauge[] = [signGauge, jobsGauge, bedGauge, shiftGauge];

  if (role === "admin") {
    title = "Hospital and staff";
    const t = staff?.totals;
    const running = h.agents.filter((a) => a.enabled).length;
    const allPending = h.approvals.filter((a) => a.status === "pending");
    gauges = [
      { key: "online", label: "Staff online", value: t ? ratio(t.online, t.active) : 0, text: t ? `${t.online} of ${t.active}` : "…", color: C.green, icon: "groups", go: "staff" },
      { key: "agents", label: "Agents on", value: ratio(running, h.agents.length), text: `${running} of ${h.agents.length}`, color: C.indigo, icon: "smart_toy", go: "governance" },
      { key: "queue", label: "Sign-offs", value: ratio(h.approvals.length - allPending.length, h.approvals.length), text: `${allPending.length} waiting`, color: C.orange, icon: "front_hand", go: "approvals" },
      shiftGauge,
    ];
    if (t?.online) live.push({ icon: "groups", text: `${plural(t.online, "person")} signed in now`, tone: C.green, go: "staff" });
    const paused = h.agents.length - running;
    if (paused) live.push({ icon: "pause_circle", text: `${plural(paused, "agent")} paused`, tone: C.orange, go: "governance" });
    if (t?.never_signed_in) live.push({ icon: "person_off", text: `${plural(t.never_signed_in, "account")} never used`, tone: C.blue, go: "staff" });
    const stuck = allPending.filter((a) => minutesSince(a.created_at) > 60).length;
    if (stuck) live.push({ icon: "hourglass_top", text: `${plural(stuck, "sign-off")} waiting over an hour`, tone: C.orange, go: "approvals" });
  } else if (role === "reception") {
    const waiting = ed.filter((e) => e.status === "waiting").length;
    gauges = [
      { key: "triaged", label: "Triaged", value: ratio(ed.length - untriaged.length, ed.length), text: `${untriaged.length} waiting`, color: C.red, icon: "monitor_heart", go: "arrivals" },
      { key: "queue", label: "In queue", value: ratio(ed.length - waiting, ed.length), text: `${waiting} seated`, color: C.blue, icon: "chair", go: "arrivals" },
      bedGauge, shiftGauge,
    ];
    if (waiting) live.push({ icon: "chair", text: `${plural(waiting, "patient")} in the waiting room`, tone: C.blue, go: "arrivals" });
  } else if (role === "ed_nurse") {
    const withVitals = ed.filter((e) => Object.keys(e.vitals ?? {}).length).length;
    // Doses for a patient still in the ED now come to the ED nurse, not the ward. A dose held for a
    // pharmacist's check is counted apart: it is not work this nurse can do yet.
    const meds = doses(h, "ed_nurse");
    gauges = [
      { key: "triaged", label: "Triaged", value: ratio(ed.length - untriaged.length, ed.length), text: `${untriaged.length} to do`, color: C.red, icon: "monitor_heart", go: "triage" },
      ...(meds.all.length ? [{ key: "meds", label: "Meds given", value: ratio(meds.given.length, meds.all.length), text: `${meds.due.length} to give`, color: C.green, icon: "medication", go: "tasks" }] : []),
      { key: "vitals", label: "Vitals done", value: ratio(withVitals, ed.length), text: `${ed.length - withVitals} missing`, color: C.purple, icon: "vital_signs", go: "triage" },
      signGauge, shiftGauge,
    ];
    if (untriaged.length) live.push({ icon: "monitor_heart", text: `${plural(untriaged.length, "patient")} to triage · longest ${duration(longest)}`, tone: longest > 15 ? C.red : C.orange, pulse: longest > 15, go: "triage" });
    if (meds.due.length) live.push({ icon: "medication", text: `Next dose: ${meds.due[0].title}`, tone: C.orange, go: "tasks" });
    if (meds.pharmacy.length) live.push({ icon: "hourglass_top", text: `${plural(meds.pharmacy.length, "dose")} waiting for pharmacy to check`, tone: C.orange, go: "tasks" });
  } else if (role === "ed_physician") {
    const high = ed.filter((e) => (e.triage_level ?? 9) <= 2).length;
    const seen = ed.filter((e) => e.status !== "waiting").length;
    gauges = [signGauge,
      { key: "seen", label: "Being seen", value: ratio(seen, ed.length), text: `${ed.length - seen} not yet`, color: C.blue, icon: "stethoscope", go: "my-patients" },
      { key: "acuity", label: "Level 1–2", value: ratio(high, ed.length), text: `${high} patients`, color: C.red, icon: "emergency", go: "ed-board" },
      shiftGauge];
    if (high) live.push({ icon: "emergency", text: `${plural(high, "high-acuity patient")} in the department`, tone: C.red, go: "ed-board" });
  } else if (role === "pharmacist") {
    const meds = h.approvals.filter((a) => a.action === "medication_order" && a.status === "approved");
    const toVerify = meds.filter((a) => !a.payload?.verified_by);
    gauges = [
      { key: "verify", label: "Verified", value: ratio(meds.length - toVerify.length, meds.length), text: `${toVerify.length} to check`, color: C.green, icon: "medication", go: "verify" },
      { key: "blocks", label: "Safety blocks", value: blocks.length ? 0 : 1, text: blocks.length ? `${blocks.length} active` : "None", color: C.red, icon: "gpp_bad", go: "approvals" },
      jobsGauge, shiftGauge];
    if (toVerify.length) live.push({ icon: "medication", text: `${plural(toVerify.length, "order")} to verify`, tone: C.orange, go: "verify", param: toVerify[0].id });
  } else if (IMAGING.has(role)) {
    const img = h.approvals.filter((a) => a.action === "imaging_order" && a.status === "approved");
    const unread = img.filter((a) => !a.payload?.report);
    gauges = [
      { key: "reported", label: "Reported", value: ratio(img.length - unread.length, img.length), text: `${unread.length} to read`, color: C.purple, icon: "radiology", go: role === "radiologist" ? "worklist" : "tasks" },
      { key: "ordered", label: "Ordered", value: ratio(img.length, h.approvals.filter((a) => a.action === "imaging_order" && a.status !== "rejected").length), text: `${h.approvals.filter((a) => a.action === "imaging_order" && a.status === "pending").length} awaiting order`, color: C.blue, icon: "hourglass_top" },
      signGauge, shiftGauge];
    if (unread.length) live.push({ icon: "radiology", text: `${plural(unread.length, "study")} ready to ${role === "radiologist" ? "read" : "scan"}`, tone: C.purple, go: role === "radiologist" ? "worklist" : "tasks" });
  } else if (role === "ward_nurse") {
    // Only this ward's doses: a dose for a patient still in the ED belongs to the ED nurse now.
    const meds = doses(h, "ward_nurse");
    const discharging = h.encounters.filter((e) => e.status === "discharging").length;
    gauges = [
      { key: "meds", label: "Meds given", value: ratio(meds.given.length, meds.all.length), text: `${meds.due.length} to give`, color: C.green, icon: "medication", go: "ward" },
      { key: "dc", label: "Discharges", value: discharging ? 0.5 : 1, text: `${discharging} in progress`, color: C.purple, icon: "logout", go: "discharges" },
      bedGauge, shiftGauge];
    if (meds.due.length) live.push({ icon: "medication", text: `Next: ${meds.due[0].title}`, tone: C.orange, go: "ward" });
    if (meds.pharmacy.length) live.push({ icon: "hourglass_top", text: `${plural(meds.pharmacy.length, "dose")} waiting for pharmacy to check`, tone: C.orange, go: "ward" });
  } else if (BEDS.has(role)) {
    gauges = [bedGauge,
      { key: "clean", label: "Cleaned", value: ratio(free, free + cleaning), text: `${cleaning} to clean`, color: C.blue, icon: "mop", go: "beds" },
      jobsGauge, shiftGauge];
    if (cleaning) live.push({ icon: "mop", text: `${plural(cleaning, "bed")} waiting for cleaning`, tone: C.blue, go: "beds" });
  } else if (THEATRE.has(role)) {
    const list = h.tasks.filter((t) => t.department === "ot");
    const left = list.filter((t) => t.status !== "done");
    title = "Theatre list";
    gauges = [
      { key: "list", label: "Theatre list", value: ratio(list.length - left.length, list.length), text: `${left.length} to go`, color: C.orange, icon: "masks", go: "tasks" },
      signGauge, jobsGauge, shiftGauge];
    if (left.length) live.push({ icon: "masks", text: `Theatre: ${plural(left.length, "case")} left · next ${left[0].title}`, tone: C.orange, go: "tasks" });
  } else if (LABS.has(role)) {
    const labs = h.approvals.filter((a) => (a.action === "lab_order" || a.action === "blood_request") && a.status === "approved");
    gauges = [
      { key: "orders", label: "Lab orders", value: ratio(allTeam.filter((t) => t.status === "done").length, Math.max(allTeam.length, labs.length)), text: `${labs.length} ordered`, color: C.indigo, icon: "science", go: "tasks" },
      jobsGauge, signGauge, shiftGauge];
  } else if (BIRTH.has(role)) {
    const ob = h.encounters.filter((e) => e.department === "obgyn");
    gauges = [{ key: "women", label: "On the unit", value: ob.length ? ob.filter((e) => e.bed_id).length / ob.length : 0, text: `${ob.length} women`, color: C.purple, icon: "pregnant_woman" }, signGauge, jobsGauge, shiftGauge];
  } else if (ICU.has(role)) {
    const icu = h.beds.filter((b) => b.bed_type === "icu");
    const occ = icu.filter((b) => b.status === "occupied").length;
    gauges = [{ key: "icu", label: "ICU beds", value: ratio(occ, icu.length), text: `${icu.length - occ} free`, color: C.red, icon: "monitor_heart", go: "beds" }, signGauge, jobsGauge, shiftGauge];
  }

  if (h.pending.length && role !== "admin") live.push({ icon: "front_hand", text: `${plural(h.pending.length, "suggestion")} waiting for your sign-off`, tone: C.orange, go: "approvals" });
  if (open.length && !urgent.length && role !== "admin") live.push({ icon: "checklist", text: `${plural(open.length, "open job")} for your team`, tone: C.blue, go: "tasks" });
  if (shift.total && shift.done < shift.total && !live.length) live.push({ icon: "fact_check", text: `Shift list ${shift.done} of ${shift.total}`, tone: C.green, go: "home" });
  return { title, gauges, live, now };
}
