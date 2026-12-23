// Notifications are derived from live data: suggestions waiting for this role, safety blocks, and recent events.
import { describeApproval } from "@/components/clinical";
import type { Heal } from "@/lib/store";
import type { AuditEntry } from "@/lib/types";

export interface Note {
  id: string; ts: string; kind: "critical" | "approval" | "update"; icon: string;
  title: string; body: string; patientId?: number | null; approvalId?: number;
}

const EVENT: Record<string, (e: AuditEntry) => [string, string] | null> = {
  "approval.approved": (e) => ["task_alt", `${e.actor} approved a suggestion`],
  "approval.rejected": (e) => ["cancel", `${e.actor} rejected a suggestion`],
  "patient.registered": (e) => ["person_add", `${e.actor} registered ${e.details?.mrn ?? "a patient"}`],
  "vitals.recorded": (e) => ["monitor_heart", `${e.actor} recorded vitals`],
  "agent.disabled": (e) => ["block", `${e.actor} paused an agent`],
  "agent.enabled": (e) => ["play_circle", `${e.actor} resumed an agent`],
};

export function buildNotes(h: Heal, audit: AuditEntry[]): Note[] {
  const notes: Note[] = [];
  for (const a of h.approvals) {
    if (a.status !== "pending") continue;
    const p = h.patient(a.patient_id);
    const d = describeApproval(a);
    if (a.payload.contraindicated) {
      notes.push({ id: `a${a.id}`, ts: a.created_at, kind: "critical", icon: "block", approvalId: a.id, patientId: a.patient_id,
        title: `Unsafe medicine blocked: ${a.payload.drug}`, body: `${p?.full_name ?? "Patient"}. ${a.payload.warnings?.join(" ") ?? ""}` });
    } else if (a.required_role === h.role) {
      notes.push({ id: `a${a.id}`, ts: a.created_at, kind: "approval", icon: d.icon, approvalId: a.id, patientId: a.patient_id,
        title: `${d.kind} needs your sign-off`, body: `${d.title} for ${p?.full_name ?? "a patient"}` });
    }
  }
  for (const e of audit) {
    const f = EVENT[e.action]?.(e);
    if (!f) continue;
    notes.push({ id: `e${e.id}`, ts: e.ts, kind: "update", icon: f[0], title: f[1], body: e.role ? `${e.role.replace("_", " ")}` : "" });
  }
  return notes.sort((x, y) => (x.kind === "critical" ? -1 : 0) - (y.kind === "critical" ? -1 : 0) || +new Date(y.ts) - +new Date(x.ts));
}
