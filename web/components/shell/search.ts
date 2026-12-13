// One search for the whole workspace, shared by the top search box and the "/" sheet. It searches only what the
// signed-in role can open: its pages, its agent's tools, patients, beds, its team's jobs, the sign-offs waiting for
// it, and the glossary. Every word typed must match; results are ranked (starts with > word starts with > contains).
import { describeApproval } from "@/components/clinical";
import { age } from "@/lib/format";
import { DEPARTMENT_LABEL, navIcon, ROLE_LABEL } from "@/lib/roles";
import type { Heal } from "@/lib/store";
import type { Drug, Tool } from "@/lib/types";
import { GLOSSARY } from "../glossary";
import { teamJobs } from "./Panel";

export type Kind = "page" | "action" | "patient" | "drug" | "bed" | "job" | "signoff" | "term";
export interface Hit {
  id: string; kind: Kind; icon: string; label: string;
  /** Labelled facts shown in columns, e.g. [["MRN", "HEAL-1001"], ["Bed", "3A-02"]]. */
  facts?: [string, string][];
  hint?: string; score: number;
  go?: [string, (string | number)?]; term?: string;
}

export const KIND_TITLE: Record<Kind, string> = {
  page: "Pages", action: "Your agent can", drug: "Formulary", patient: "Patients", bed: "Beds", job: "Team jobs", signoff: "Waiting for your sign-off", term: "Terms",
};
const ORDER: Kind[] = ["page", "action", "patient", "drug", "signoff", "job", "bed", "term"];
const LIMIT: Record<Kind, number> = { drug: 5, page: 5, action: 5, patient: 6, bed: 4, job: 4, signoff: 4, term: 3 };

function scoreOf(words: string[], fields: (string | null | undefined)[]): number {
  const hay = fields.filter(Boolean).map((f) => f!.toLowerCase());
  if (!hay.length) return 0;
  let total = 0;
  for (const w of words) {
    let best = 0;
    hay.forEach((h, i) => {
      const weight = i === 0 ? 1 : 0.6; // the first field is the name
      if (h.startsWith(w)) best = Math.max(best, 3 * weight);
      else if (new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`).test(h)) best = Math.max(best, 2 * weight);
      else if (h.includes(w)) best = Math.max(best, 1 * weight);
    });
    if (!best) return 0;
    total += best;
  }
  return total;
}

export function searchAll(h: Heal, tools: Tool[] | null | undefined, q: string, drugs?: Drug[] | null): { kind: Kind; hits: Hit[] }[] {
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const hits: Hit[] = [];
  const add = (hit: Omit<Hit, "score">, fields: (string | null | undefined)[]) => {
    const score = scoreOf(words, fields);
    if (score) hits.push({ ...hit, score });
  };

  // Pages this role can open.
  const pages = [
    { id: "home", label: "Overview", icon: "home" }, { id: "agent", label: "My agent", icon: "smart_toy" },
    ...(h.manifest?.manifest.nav ?? []).map((n) => ({ id: n.id, label: n.label, icon: navIcon(n.icon) })),
    { id: "requests", label: "Activity", icon: "timeline" }, { id: "activity", label: "Log", icon: "history" }, { id: "notifications", label: "Notifications", icon: "notifications" },
    { id: "knowledge", label: "Knowledge", icon: "local_library" },
  ].filter((p, i, a) => a.findIndex((x) => x.id === p.id) === i);
  for (const p of pages) add({ id: `page-${p.id}`, kind: "page", icon: p.icon, label: p.label, hint: "Open page", go: [p.id] },
    [p.label, p.id.replace(/-/g, " "), p.id === "activity" ? "activity log history" : p.id === "requests" ? "chat requests" : ""]);

  // What this role's agent can do.
  const mine = new Set(h.manifest?.manifest.tools ?? []);
  for (const t of tools ?? []) {
    if (!mine.has(t.name)) continue;
    add({ id: `tool-${t.name}`, kind: "action", icon: t.tier === "T2" ? "front_hand" : t.tier === "T0" ? "visibility" : "bolt", label: t.display_name,
      facts: [["Type", t.tier === "T2" ? "Suggests, a person signs" : t.tier === "T0" ? "Looks up" : "Does it for you"], ["Team", DEPARTMENT_LABEL[t.department] ?? t.department]],
      hint: t.description, go: ["agent", t.name] }, [t.display_name, t.description, t.name.replace(/[._]/g, " ")]);
  }

  // Patients, with where they are now.
  for (const p of h.patients) {
    const e = h.encounterOf(p.id);
    const b = h.bed(e?.bed_id);
    const where = b ? `${b.ward} ${b.label}` : e ? DEPARTMENT_LABEL[e.department] ?? e.department : "Not in hospital";
    add({ id: `pt-${p.id}`, kind: "patient", icon: "person", label: p.full_name,
      facts: [["MRN", p.mrn], ["Age", `${age(p.date_of_birth)}${p.sex}`], ["Where", where], ...(e?.chief_complaint ? [["Complaint", e.chief_complaint] as [string, string]] : [])],
      go: ["patient", p.id] }, [p.full_name, p.mrn, where, e?.chief_complaint, p.allergies.join(" ")]);
  }

  // Beds.
  for (const b of h.beds) {
    const p = h.patient(b.patient_id);
    add({ id: `bed-${b.id}`, kind: "bed", icon: "bed", label: `${b.ward} ${b.label}`,
      facts: [["Status", b.status.replace(/_/g, " ")], ["Patient", p?.full_name ?? "–"], ["Type", b.bed_type]],
      go: p ? ["patient", p.id] : ["beds"] }, [`${b.label} ${b.ward}`, b.status, p?.full_name, b.bed_type]);
  }

  // This team's open jobs.
  for (const t of teamJobs(h.tasks, h.manifest?.department, h.role)) {
    const enc = h.encounters.find((e) => e.id === t.encounter_id);
    const p = h.patient(enc?.patient_id);
    add({ id: `job-${t.id}`, kind: "job", icon: "inbox", label: t.title,
      facts: [["Priority", t.payload?.priority ?? "routine"], ["Patient", p?.full_name ?? "–"], ["Status", t.status.replace(/_/g, " ")]],
      go: p ? ["patient", p.id] : ["tasks"] }, [t.title, p?.full_name, t.payload?.details, t.assigned_role ? ROLE_LABEL[t.assigned_role] : null]);
  }

  // Sign-offs waiting for this role.
  for (const a of h.pending) {
    const d = describeApproval(a);
    const p = h.patient(a.patient_id);
    add({ id: `ap-${a.id}`, kind: "signoff", icon: d.icon, label: d.title,
      facts: [["Kind", d.kind], ["Patient", p?.full_name ?? "–"]], go: ["approvals", a.id] }, [d.title, d.kind, p?.full_name]);
  }

  // Medicines, for roles that use the formulary.
  for (const d of drugs ?? []) {
    add({ id: `drug-${d.id}`, kind: "drug", icon: "medication", label: d.name,
      facts: [["Class", d.drug_class], ["Route", d.route], ["How often", d.frequency]], go: ["formulary", d.id] }, [d.name, d.drug_class, d.route]);
  }

  // Glossary: only terms whose name starts with what was typed, so short words do not drag in every definition.
  for (const [k, v] of Object.entries(GLOSSARY)) {
    const hit = { id: `term-${k}`, kind: "term" as const, icon: "menu_book", label: k, hint: v, term: k };
    const sc = scoreOf(words, [k]);
    if (sc >= 2 * words.length) hits.push({ ...hit, score: sc });
  }

  return ORDER.map((kind) => ({ kind, hits: hits.filter((x) => x.kind === kind).sort((a, b) => b.score - a.score).slice(0, LIMIT[kind]) }))
    .filter((g) => g.hits.length)
    // The group holding the single best match comes first.
    .sort((a, b) => b.hits[0].score - a.hits[0].score || ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind));
}
