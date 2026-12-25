"use client";
// Maps the current view (from the URL hash) to a screen. Home depends on the role's manifest.
import { useHeal } from "@/lib/store";
import { Empty } from "../ui";
import { ViewBoundary } from "../shell/boundary";
import { Governance } from "./admin";
import { AdminHome, TeamHome } from "./agent";
import { Appointments } from "./appointments";
import { RoleAssistant } from "./assistant";
import { ActivityLog } from "./activity";
import { ChatActivity } from "./requests";
import { AuditLog } from "./common";
import { Approvals } from "./signoffs";
import { TaskList } from "./tasks";
import { Inbox } from "./chats";
import { Knowledge } from "./knowledge";
import { EdBoard, PhysicianOverview, Triage } from "./ed";
import { PatientProfile } from "./profile";
import { Formulary, PharmacyVerify } from "./pharmacy";
import { RadiologyReport, RadiologyWorklist } from "./radiology";
import { Arrivals, FrontDesk } from "./reception";
import { Staff } from "./staff";
import { BedBoard, Discharges, Handover, Ward } from "./ward";

const HOME: Record<string, React.ComponentType> = {
  reception: FrontDesk, ed_nurse: Triage, ed_physician: PhysicianOverview, radiologist: RadiologyWorklist,
  pharmacist: PharmacyVerify, ward_nurse: Ward, admin: AdminHome,
};

const VIEWS: Record<string, React.ComponentType> = {
  appointments: Appointments, "front-desk": FrontDesk, arrivals: Arrivals, triage: Triage, "ed-board": () => <EdBoard />, "my-patients": () => <EdBoard mine />,
  worklist: RadiologyWorklist, reports: RadiologyReport, verify: PharmacyVerify, formulary: Formulary,
  ward: Ward, handover: Handover, discharges: Discharges, approvals: Approvals, tasks: TaskList, beds: BedBoard,
  audit: AuditLog, activity: ActivityLog, requests: ChatActivity, notifications: Inbox, patient: PatientProfile, patients: PatientProfile, governance: Governance, staff: Staff, agent: RoleAssistant,
  knowledge: Knowledge,
};

// Pages every role has. Everything else must be on the workspace's own navigation, for administrators too: an
// administrator sees another role's pages only after opening that role's workspace from the admin home.
const EVERYONE = new Set(["home", "agent", "notifications", "patient", "activity", "requests", "knowledge"]);

export function Views() {
  const { view, role, manifest, go, user } = useHeal();
  if (!manifest) return null;
  const Home = HOME[role] ?? TeamHome;
  // The audit log is for administrators only; everyone else has the Log.
  const allowed = view === "audit" ? user.role === "admin" && role === "admin" : EVERYONE.has(view) || manifest.manifest.nav.some((n) => n.id === view);
  const View = view === "home" ? Home : allowed ? VIEWS[view] : undefined;
  if (!View) return <Empty icon="explore_off" title="Nothing here" action={<button className="text-primary" onClick={() => go("home")}>Back to overview</button>}>This page is not part of your workspace.</Empty>;
  // Fenced: a screen that throws loses itself, not the workspace around it.
  return (
    <ViewBoundary resetKey={`${role}-${view}`} onBack={() => go("home")}>
      <View key={`${role}-${view}`} />
    </ViewBoundary>
  );
}
