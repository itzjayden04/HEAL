// What the dynamic island tracks for each role. Every role sees live progress on the work it is responsible for:
// a triage nurse sees the queue being triaged, a pharmacist sees orders being verified, a surgeon sees the theatre
// list, the administrator sees staff. "Now" is the job you have started; rings are the shift at a glance.
import { duration, minutesSince } from "@/lib/format";
import type { Heal } from "@/lib/store";
import type { StaffStats, Task } from "@/lib/types";
import { teamJobs } from "./Panel";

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
    gauges = [
      { key: "triaged", label: "Triaged", value: ratio(ed.length - untriaged.length, ed.length), text: `${untriaged.length} to do`, color: C.red, icon: "monitor_heart", go: "triage" },
      { key: "vitals", label: "Vitals done", value: ratio(withVitals, ed.length), text: `${ed.length - withVitals} missing`, color: C.purple, icon: "vital_signs", go: "triage" },
      signGauge, shiftGauge,
    ];
    if (untriaged.length) live.push({ icon: "monitor_heart", text: `${plural(untriaged.length, "patient")} to triage · longest ${duration(longest)}`, tone: longest > 15 ? C.red : C.orange, pulse: longest > 15, go: "triage" });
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
    const meds = h.tasks.filter((t) => t.title.startsWith("Give "));
    const due = meds.filter((t) => t.status !== "done");
    const discharging = h.encounters.filter((e) => e.status === "discharging").length;
    gauges = [
      { key: "meds", label: "Meds given", value: ratio(meds.length - due.length, meds.length), text: `${due.length} due`, color: C.green, icon: "medication", go: "ward" },
      { key: "dc", label: "Discharges", value: discharging ? 0.5 : 1, text: `${discharging} in progress`, color: C.purple, icon: "logout", go: "discharges" },
      bedGauge, shiftGauge];
    if (due.length) live.push({ icon: "medication", text: `Next: ${due[0].title}`, tone: C.orange, go: "ward" });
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
