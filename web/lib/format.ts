export function minutesSince(iso: string) {
  return Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
}

export function duration(mins: number) {
  if (mins < 60) return `${mins}m`;
  if (mins < 1440) return `${Math.floor(mins / 60)}h ${String(mins % 60).padStart(2, "0")}m`;
  return `${Math.floor(mins / 1440)}d`;
}

export function ago(iso: string) {
  const m = minutesSince(iso);
  return m < 1 ? "just now" : `${duration(m)} ago`;
}

export function clock(iso: string) {
  return new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });
}

export function age(dob: string) {
  const d = new Date(dob);
  const now = new Date();
  let a = now.getFullYear() - d.getFullYear();
  if (now < new Date(now.getFullYear(), d.getMonth(), d.getDate())) a--;
  return a;
}

export const initials = (name: string) =>
  name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase();

export const titleCase = (s: string) => s.replace(/[_.-]/g, " ").replace(/^\w/, (c) => c.toUpperCase());

export const greeting = () => {
  const h = new Date().getHours();
  return h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
};

// ---------------------------------------------------------------- emergency waits
/** The four-hour decision target. It is the only line on the ED board worth a colour. */
export const ED_TARGET_MIN = 240;
/** Nobody waits two days in an emergency department. Past this, the arrival time is a record problem,
 *  not a wait, and the board says so rather than printing a red "30d" that no one can act on. */
const ED_CHECK_MIN = 48 * 60;

export interface EdWait { text: string; note: string | null; over: boolean }

/**
 * A wait in the units an emergency department speaks in: minutes, then hours. Days are never a wait here,
 * so a value that large is annotated instead of being printed flatly and coloured like a real breach.
 */
export function edWait(mins: number): EdWait {
  if (mins >= ED_CHECK_MIN) return { text: `${Math.round(mins / 1440)} d`, note: "check this record", over: false };
  if (mins < 60) return { text: `${mins} min`, note: null, over: false };
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return { text: m ? `${h} h ${m} min` : `${h} h`, note: null, over: mins > ED_TARGET_MIN };
}

// ---------------------------------------------------------------- agents
/** Each agent's own icon. The server sends every one of the 41 as "Olive · <role>" with the same mascot face
 *  (api/app/hospital.py), which tells a reader nothing about which system actor acted — so the screens that
 *  list agents side by side show the role each one belongs to instead. */
const AGENT_ICON: Record<string, string> = {
  liaison: "forum", reception_agent: "badge", triage_agent: "ecg_heart", medicine_agent: "cardiology",
  surgery_agent: "content_cut", ortho_agent: "orthopedics", obgyn_agent: "pregnant_woman", paeds_agent: "child_care",
  icu_agent: "monitor_heart", anaesthesia_agent: "airwave", psych_agent: "psychology", clinic_agent: "medical_services",
  ward_agent: "bed", icu_nursing_agent: "vital_signs", midwife_agent: "baby_changing_station", theatre_agent: "masks",
  dialysis_agent: "water_drop", nursing_office_agent: "supervisor_account", radiology_agent: "radiology",
  radiography_agent: "settings_overscan", lab_agent: "science", pathology_agent: "biotech", bloodbank_agent: "bloodtype",
  pharmacy_agent: "medication", physio_agent: "directions_walk", ot_therapy_agent: "accessibility_new",
  dietetics_agent: "restaurant", socialwork_agent: "diversity_3", bed_agent: "hotel", records_agent: "folder_open",
  billing_agent: "receipt_long", porter_agent: "transfer_within_a_station", housekeeping_agent: "cleaning_services",
  cssd_agent: "sanitizer", infection_agent: "coronavirus", biomed_agent: "build", quality_agent: "verified",
  ems_agent: "ambulance", stores_agent: "inventory_2", food_agent: "restaurant_menu",
};

/** Who an agent is: the role it works for, and that role's icon. */
export function agentFace(name: string, displayName?: string | null): { label: string; icon: string } {
  const role = (displayName ?? "").replace(/^Olive\s*[·.-]\s*/i, "").trim();
  return { label: role || titleCase(name.replace(/_agent$/, "")), icon: AGENT_ICON[name] ?? "smart_toy" };
}
