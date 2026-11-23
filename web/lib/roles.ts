// Display-only details per role: the demo persona and an icon. Permissions live in the API manifests.
export interface Persona { name: string; title: string; initials: string; icon: string; blurb: string }

export const PERSONAS: Record<string, Persona> = {
  reception: { name: "Sarah Lin", title: "Intake officer", initials: "SL", icon: "badge", blurb: "Register arrivals and keep the waiting room moving." },
  ed_nurse: { name: "Maria Chen, RN", title: "Triage lead", initials: "MC", icon: "ecg_heart", blurb: "Record vitals, confirm triage, watch the board." },
  ed_physician: { name: "Dr. Aisha Rao", title: "ED attending", initials: "AR", icon: "stethoscope", blurb: "Review patients and sign off agent suggestions." },
  radiologist: { name: "Dr. Marcus Vance", title: "Attending radiologist", initials: "MV", icon: "radiology", blurb: "Read studies and sign reports." },
  pharmacist: { name: "David Cho, PharmD", title: "Clinical pharmacist", initials: "DC", icon: "medication", blurb: "Verify orders against the formulary." },
  ward_nurse: { name: "Sarah Cho, RN", title: "Ward 3A", initials: "SC", icon: "bed", blurb: "Run the ward, hand over, discharge." },
  admin: { name: "Dr. Julian Thorne", title: "CMIO", initials: "JT", icon: "admin_panel_settings", blurb: "Govern agents, tools and tiers." },
  lab_tech: { name: "Elena Rostova", title: "Lab scientist", initials: "ER", icon: "science", blurb: "MVP stub, configured from its manifest." },
  surgeon: { name: "Dr. Claire Sterling", title: "Chief of surgery", initials: "CS", icon: "content_cut", blurb: "MVP stub, configured from its manifest." },
};

export const persona = (role: string | null): Persona =>
  (role && PERSONAS[role]) || { name: "Demo user", title: "", initials: "DU", icon: "person", blurb: "" };

// Manifest icon names -> Material Symbols.
const NAV_ICON: Record<string, string> = {
  clipboard: "assignment_ind", users: "group", activity: "monitor_heart", "layout-grid": "dashboard",
  "check-circle": "task_alt", inbox: "inbox", bed: "bed", scroll: "receipt_long", stethoscope: "stethoscope",
  scan: "radiology", "file-text": "description", pill: "medication", "book-open": "menu_book",
  "bed-double": "king_bed", repeat: "sync_alt", "log-out": "logout", shield: "shield_person",
};
export const navIcon = (name: string) => NAV_ICON[name] ?? name;

export const DEPARTMENT_LABEL: Record<string, string> = {
  ed: "Emergency", ward: "Ward", pharmacy: "Pharmacy", radiology: "Radiology", reception: "Reception",
  liaison: "Liaison", shared: "Shared", admin: "Admin", lab: "Laboratory", surgery: "Surgery",
};

export const ROLE_LABEL: Record<string, string> = {
  reception: "Reception", ed_nurse: "ED nurse", ed_physician: "ED physician", radiologist: "Radiologist",
  pharmacist: "Pharmacist", ward_nurse: "Ward nurse", admin: "Admin", lab_tech: "Lab", surgeon: "Surgery",
};
