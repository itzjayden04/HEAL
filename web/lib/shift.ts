"use client";
// Shift checklist: the few things each role must get through every shift, ticked off as they go.
// Saved per person, per role and per day in this browser. The dynamic island shows the progress.
import { useCallback, useSyncExternalStore } from "react";

const BY_GROUP: Record<string, string[]> = {
  Doctors: ["Read the handover", "Review new results", "See every patient on my list", "Sign drafted notes and orders", "Update families who are waiting", "Hand over open issues"],
  Nursing: ["Take handover at the bedside", "Check allergy bands and IDs", "Give medicines that are due", "Record observations on time", "Update fall and pressure risks", "Hand over with SBAR"],
  Diagnostics: ["Check analysers and equipment are ready", "Clear the urgent worklist first", "Call critical results within 30 minutes", "Sign or release results", "Hand over pending work"],
  "Pharmacy and allied health": ["Review new referrals", "See urgent patients first", "Document every contact", "Order equipment or supplies needed", "Plan tomorrow's caseload"],
  Operations: ["Check today's job list", "Clear urgent jobs first", "Update the status of every job", "Report anything broken or unsafe", "Hand over open jobs"],
  Administration: ["Review who is on shift", "Check agents are running", "Clear account requests", "Read the audit log for anything unusual", "Cover the front desk if needed"],
};

const BY_ROLE: Record<string, string[]> = {
  admin: ["Review who is on shift", "Check every agent is running", "Add or update staff accounts", "Read the audit log for password views", "Clear approvals stuck over an hour", "Cover the front desk if needed"],
  reception: ["Open the front desk and queue", "Register every walk-in", "Check ID and allergies at registration", "Tell triage about anyone who looks unwell", "Book follow-ups before patients leave", "Close the day's arrivals list"],
  ed_nurse: ["Take handover of the department", "Triage every arrival within 15 minutes", "Record a full set of vitals", "Re-check level 1 and 2 patients hourly", "Escalate NEWS 5 or more", "Hand over with SBAR"],
  ed_physician: ["Board round at shift start", "See level 1 and 2 patients first", "Sign triage, imaging and dose suggestions", "Decide admit or discharge within 4 hours", "Write referrals for admissions", "Hand over unwell patients"],
  surgeon: ["Confirm today's theatre list", "Check consent and site marking", "Review pre-op bloods and imaging", "Write op notes straight after each case", "Sign post-op orders", "Ward round post-op patients"],
  anaesthetist: ["Pre-op assess today's list", "Confirm fasting and airway plans", "Check blood is available for big cases", "Sign anaesthetic plans", "Pain round in recovery and wards"],
  obstetrician: ["Labour ward board round", "Review CTGs and partograms", "Sign management plans", "Review postnatal mothers", "Hand over high-risk women"],
  midwife: ["Take handover on labour ward", "Partogram entries on time", "Check fetal heart and contractions", "Call the obstetrician early when worried", "Postnatal checks for mother and baby", "Hand over with SBAR"],
  intensivist: ["ICU ward round with the nurses", "Review ventilation and sedation plans", "Sign suggested doses and bloods", "Update families", "Plan step-downs to the ward"],
  icu_nurse: ["Bedside handover and safety check", "Ventilator bundle check", "Line and pressure area check", "Hourly observations", "Call the intensivist early", "Hand over with SBAR"],
  ward_nurse: ["Take handover", "Medicine round on time", "Observations and NEWS", "Fall and pressure risk checks", "Move discharges along", "Hand over with SBAR"],
  ot_nurse: ["Check the theatre list and sets", "WHO safety checklist for every case", "Instrument and swab counts", "Recovery handover", "Send sets back to CSSD"],
  radiologist: ["Read urgent and ED studies first", "Call critical findings", "Sign drafted reports", "Clear the outpatient backlog", "Hand over unreported studies"],
  radiographer: ["Check scanners are ready", "Safety screen every patient", "Scan urgent requests first", "Tell the radiologist images are ready", "Hand over pending scans"],
  lab_tech: ["Run quality controls", "Process urgent samples first", "Call critical values", "Request re-collections quickly", "Release verified results"],
  pharmacist: ["Verify new medicine orders", "Check allergy and kidney blocks", "Reconcile medicines for new admissions", "Counsel patients going home", "Check controlled drug records"],
  bed_manager: ["Morning bed census", "Match admissions to free beds", "Chase beds waiting for cleaning", "Plan today's discharges with wards", "Escalate if occupancy passes 90%"],
  housekeeping: ["Check the cleaning queue", "Clean discharge beds first", "Mark beds clean when done", "Restock cleaning supplies", "Report spills and hazards"],
  porter: ["Check the job list", "Urgent moves first", "Confirm hand-over at each end", "Mark jobs done"],
  infection_control: ["Review new isolation alerts", "Check isolation rooms are in use correctly", "Hand hygiene audit", "Write outbreak notes if needed"],
  nurse_manager: ["Check staffing against acuity", "Move staff to where acuity is high", "Review incidents", "Chase overdue jobs"],
  ems_dispatcher: ["Log every call", "Pre-alert the ED for priority cases", "Check ED capacity before transfers", "Close completed transfers"],
};

export const shiftItems = (role: string, group?: string | null) => BY_ROLE[role] ?? BY_GROUP[group ?? "Operations"] ?? BY_GROUP.Operations;

const today = () => new Date().toISOString().slice(0, 10);
const keyOf = (user: string, role: string) => `heal.shift.${user}.${role}.${today()}`;
const listeners = new Set<() => void>();
const cache = new Map<string, string>();

function read(k: string): string {
  if (!cache.has(k)) { let v = "[]"; try { v = localStorage.getItem(k) ?? "[]"; } catch {} cache.set(k, v); }
  return cache.get(k)!;
}

export function useShift(user: string, role: string, group?: string | null) {
  const k = keyOf(user, role);
  const raw = useSyncExternalStore((cb) => { listeners.add(cb); return () => listeners.delete(cb); }, () => read(k), () => "[]");
  const done: number[] = JSON.parse(raw);
  const items = shiftItems(role, group);
  const toggle = useCallback((i: number) => {
    const cur: number[] = JSON.parse(read(k));
    const next = cur.includes(i) ? cur.filter((x) => x !== i) : [...cur, i];
    const v = JSON.stringify(next);
    cache.set(k, v);
    try { localStorage.setItem(k, v); } catch {}
    listeners.forEach((l) => l());
  }, [k]);
  return { items, done, toggle, progress: items.length ? done.filter((i) => i < items.length).length / items.length : 0 };
}
