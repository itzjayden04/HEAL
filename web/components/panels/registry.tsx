"use client";
// Maps manifest panel ids (role_manifests.manifest.home_panels / nav ids) to components.
// Adding a department is mostly config: new ids fall back to PlaceholderPanel.
import { ApprovalsPanel } from "./ApprovalsPanel";
import { AuditPanel } from "./AuditPanel";
import { BedsPanel } from "./BedsPanel";
import { EncountersPanel } from "./EncountersPanel";
import { FormularyPanel } from "./FormularyPanel";
import { PlaceholderPanel } from "./PlaceholderPanel";
import { TasksPanel } from "./TasksPanel";

export function Panel({ id, role, refresh }: { id: string; role: string; refresh: () => void }) {
  switch (id) {
    case "approvals":
      return <ApprovalsPanel role={role} onChange={refresh} />;
    case "triage_queue":
    case "triage":
      return <EncountersPanel title="Triage queue" department="ed" />;
    case "my_patients":
    case "my-patients":
      return <EncountersPanel title="My patients" department="ed" />;
    case "ed_board":
    case "ed-board":
      return <EncountersPanel title="ED board" department="ed" />;
    case "arrivals":
      return <EncountersPanel title="Today's arrivals" />;
    case "bed_summary":
      return <BedsPanel compact />;
    case "beds":
      return <BedsPanel />;
    case "ward_beds":
    case "ward":
      return <BedsPanel wards={["Ward 3A", "Ward 3B"]} />;
    case "tasks":
      return <TasksPanel role={role} />;
    case "task-inbox":
      return <TasksPanel />;
    case "audit":
      return <AuditPanel />;
    case "formulary":
      return <FormularyPanel />;
    default:
      return <PlaceholderPanel id={id} />;
  }
}
