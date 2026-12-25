// Labels for work types and departments. The source of truth is api/app/hospital.py; unknown keys fall back
// to a readable form of the key, so a new work type still shows sensibly before this list is regenerated.
export interface Persona { name: string; title: string; initials: string; icon: string; blurb: string }

const humanize = (k: string) => k.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());
const withFallback = (m: Record<string, string>) =>
  new Proxy(m, { get: (t, k: string) => (k in t ? t[k] : typeof k === "string" ? humanize(k) : undefined) });

export const ROLE_LABEL: Record<string, string> = withFallback({
  "reception": "Reception",
  "ed_nurse": "ED Nurse",
  "ed_physician": "ED Physician",
  "physician": "Physician (Medicine)",
  "surgeon": "Surgeon",
  "orthopaedic": "Orthopaedic Surgeon",
  "obstetrician": "Obstetrician",
  "paediatrician": "Paediatrician",
  "intensivist": "Intensivist",
  "anaesthetist": "Anaesthetist",
  "psychiatrist": "Psychiatrist",
  "clinic_doctor": "Clinic Doctor (Outpatients)",
  "ward_nurse": "Ward Nurse",
  "icu_nurse": "ICU Nurse",
  "midwife": "Midwife",
  "ot_nurse": "Theatre Nurse",
  "dialysis_nurse": "Dialysis Nurse",
  "nurse_manager": "Nurse Manager",
  "radiologist": "Radiologist",
  "radiographer": "Radiographer",
  "lab_tech": "Lab Scientist",
  "pathologist": "Pathologist",
  "blood_bank": "Blood Bank Scientist",
  "pharmacist": "Pharmacist",
  "physiotherapist": "Physiotherapist",
  "occupational_therapist": "Occupational Therapist",
  "dietitian": "Dietitian",
  "social_worker": "Medical Social Worker",
  "bed_manager": "Bed Manager",
  "records_coder": "Medical Records and Coding",
  "billing": "Billing Officer",
  "porter": "Porter",
  "housekeeping": "Housekeeping",
  "cssd": "Sterile Services (CSSD)",
  "infection_control": "Infection Control Nurse",
  "biomedical": "Biomedical Engineer",
  "quality": "Quality and Patient Safety",
  "ems_dispatcher": "Ambulance Dispatcher",
  "stores": "Stores and Supplies",
  "food_services": "Food Services",
  "admin": "Administrator"
});

export const DEPARTMENT_LABEL: Record<string, string> = withFallback({
  "shared": "Shared",
  "liaison": "Chat",
  "admin": "Administration",
  "reception": "Registration",
  "ed": "Emergency",
  "medicine": "Internal Medicine",
  "surgery": "General Surgery",
  "orthopaedics": "Orthopaedics",
  "obgyn": "Obstetrics and Gynaecology",
  "paediatrics": "Paediatrics",
  "icu": "Intensive Care",
  "anaesthesia": "Anaesthesia",
  "ot": "Operating Theatre",
  "psychiatry": "Psychiatry",
  "opd": "Outpatient Clinics",
  "dialysis": "Dialysis",
  "ward": "Wards",
  "nursing": "Nursing Office",
  "radiology": "Radiology",
  "lab": "Laboratory",
  "pathology": "Pathology",
  "blood_bank": "Blood Bank",
  "pharmacy": "Pharmacy",
  "physio": "Physiotherapy",
  "occ_therapy": "Occupational Therapy",
  "dietetics": "Dietetics",
  "social_work": "Medical Social Work",
  "bed_management": "Bed Management",
  "records": "Medical Records",
  "billing": "Billing",
  "porter": "Porters",
  "housekeeping": "Housekeeping",
  "cssd": "Sterile Services (CSSD)",
  "infection_control": "Infection Control",
  "biomed": "Biomedical Engineering",
  "quality": "Quality and Patient Safety",
  "ems": "Ambulance Service",
  "stores": "Stores and Supplies",
  "food_services": "Food Services"
});

export const ROLE_ICON: Record<string, string> = {
  "reception": "badge",
  "ed_nurse": "ecg_heart",
  "ed_physician": "stethoscope",
  "physician": "cardiology",
  "surgeon": "content_cut",
  "orthopaedic": "orthopedics",
  "obstetrician": "pregnant_woman",
  "paediatrician": "child_care",
  "intensivist": "monitor_heart",
  "anaesthetist": "airwave",
  "psychiatrist": "psychology",
  "clinic_doctor": "medical_services",
  "ward_nurse": "bed",
  "icu_nurse": "vital_signs",
  "midwife": "baby_changing_station",
  "ot_nurse": "masks",
  "dialysis_nurse": "water_drop",
  "nurse_manager": "supervisor_account",
  "radiologist": "radiology",
  "radiographer": "settings_overscan",
  "lab_tech": "science",
  "pathologist": "biotech",
  "blood_bank": "bloodtype",
  "pharmacist": "medication",
  "physiotherapist": "directions_walk",
  "occupational_therapist": "accessibility_new",
  "dietitian": "restaurant",
  "social_worker": "diversity_3",
  "bed_manager": "hotel",
  "records_coder": "folder_open",
  "billing": "receipt_long",
  "porter": "transfer_within_a_station",
  "housekeeping": "cleaning_services",
  "cssd": "sanitizer",
  "infection_control": "coronavirus",
  "biomedical": "build",
  "quality": "verified",
  "ems_dispatcher": "ambulance",
  "stores": "inventory_2",
  "food_services": "restaurant_menu",
  "admin": "admin_panel_settings"
};

// Manifest colour names -> system colours.
const COLOR: Record<string, string> = {
  sky: "var(--c-blue-deep)", blue: "var(--c-blue-deep)", rose: "var(--c-pink-deep)", pink: "var(--c-pink-deep)", red: "var(--c-red-deep)",
  orange: "var(--c-orange-deep)", amber: "var(--c-orange-deep)", indigo: "var(--c-indigo-deep)", violet: "var(--c-purple-deep)",
  teal: "var(--c-teal-deep)", emerald: "var(--c-green-deep)", slate: "var(--c-gray-deep)",
};
export const roleColor = (c: string | null | undefined) => (c && COLOR[c]) || "var(--c-primary)";

// Manifest icon names -> Material Symbols.
const NAV_ICON: Record<string, string> = {
  clipboard: "assignment_ind", users: "group", activity: "monitor_heart", "layout-grid": "dashboard",
  "check-circle": "task_alt", inbox: "inbox", bed: "bed", scroll: "receipt_long", stethoscope: "stethoscope",
  scan: "radiology", "file-text": "description", pill: "medication", "book-open": "menu_book",
  "bed-double": "king_bed", repeat: "sync_alt", "log-out": "logout", shield: "shield_person", library: "local_library",
  "id-card": "id_card", timeline: "timeline", calendar: "calendar_month", smart_toy: "smart_toy",
};
export const navIcon = (name: string) => NAV_ICON[name] ?? name;

/** Doctor work types. A doctor's suggestion is signed by the doctor whose agent made it. */
export const DOCTOR_ROLES = new Set(["ed_physician", "physician", "surgeon", "orthopaedic", "obstetrician", "paediatrician",
  "intensivist", "anaesthetist", "psychiatrist", "clinic_doctor"]);
export const approverText = (role: string) => (DOCTOR_ROLES.has(role) ? "the doctor who asked" : ROLE_LABEL[role]);

/** Each page's own colour, on its menu tile and beside its title, so a page is known at a glance. Cool colours only
 *  (tokens in app/globals.css): red, amber and green stay reserved for unsafe, waiting and done. */
export type Hue = "blue" | "indigo" | "violet" | "magenta" | "teal" | "mint" | "slate";
const VIEW_HUE: Record<string, Hue> = {
  home: "teal", notifications: "blue", approvals: "violet", tasks: "indigo", beds: "mint", patients: "blue", patient: "blue",
  requests: "magenta", knowledge: "teal", activity: "slate", audit: "slate", governance: "indigo", staff: "violet",
  "front-desk": "teal", arrivals: "blue", appointments: "magenta", triage: "magenta", "ed-board": "blue", "my-patients": "teal",
  worklist: "violet", reports: "indigo", verify: "mint", formulary: "teal", ward: "mint", handover: "indigo", discharges: "violet",
};
export const viewHue = (view: string): Hue => VIEW_HUE[view] ?? "teal";
export const hueVar = (h: Hue) => `var(--h-${h})`;
