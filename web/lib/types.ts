export type Tier = "T0" | "T1" | "T2" | "T3";

export interface NavItem { id: string; label: string; icon: string }

export interface ManifestSummary { role: string; display_name: string; department: string; color: string }

export interface Manifest extends ManifestSummary {
  manifest: {
    nav: NavItem[];
    home_panels: string[];
    agents: string[];
    tools: string[];
    max_tier: Tier;
    can_approve: string[];
    summary?: string;
    group?: string;
    icon?: string;
    department_label?: string;
    assistant?: Assistant;
  };
}

/** A role assistant: a mission line and what the assistant does for that job (app/assistants.py). */
export interface Assistant { mission: string; features: AssistantFeature[]; unavailable_image_features: number }
export interface AssistantFeature {
  id: string; title: string; blurb: string; tool: string | null; view: string | null;
  section: "watch" | "write" | "decide" | "handoff"; frontier: boolean; form?: FormField[]; basis?: string;
  /** Paperwork and requests: the steps of the form (app/forms.py). */
  special?: "diagnosis" | "prescription";
  steps?: StepField[]; kit_kind?: "note" | "doc" | "request" | "suggest"; needs_patient?: boolean;
  image_ai?: ("chest" | "wrist")[] | null; unavailable?: boolean;
}
export interface StepField {
  name: string; label: string;
  type: "choice" | "multi" | "checklist" | "number" | "scale" | "time" | "date" | "text" | "long" | "numbers" | "vitals" | "rows";
  required: boolean; options: string[]; unit: string | null; min: number | null; max: number | null; chips: string[];
  prefill: string | null; exclusive?: string;
  /** A follow-up: shown only when an earlier step was answered this way (api/app/forms.py). */
  when?: { field: string; op: "=" | "!="; value: string } | null;
  /** Pick-one and tick-any steps also take a typed answer. */
  other?: boolean;
}
export interface FormField {
  name: string; label: string; type: "int" | "float" | "bool" | "choice" | "text" | "encounter"; unit: string | null;
  required: boolean; help: string | null; options: { value: string; label: string }[];
  /** Vitals key the server falls back to when this is left blank (api/app/calc.py). */
  record?: string;
}
export interface CalcResult {
  score: number | null; band: string; tone: "ok" | "info" | "warn" | "critical"; summary: string;
  breakdown: [string, string | number][]; flags: string[]; actions: string[]; basis: string; advisory: string;
  approval_id?: number; waiting_for?: string; note_id?: number; title?: string; body?: string;
}

export interface Agent {
  name: string; display_name: string; department: string; description: string;
  max_tier: Tier; tools: string[]; enabled: boolean;
}

/** Whether anyone has actually asked about allergies. An empty list on its own means nobody asked. */
export type AllergyStatus = "recorded" | "none_confirmed" | "not_confirmed";

export interface Patient {
  id: number; mrn: string; full_name: string; date_of_birth: string; sex: string;
  weight_kg: number | null; egfr: number | null; allergies: string[];
  /** api/app/schemas.py PatientOut. Absent on an older server: treat that as "not_confirmed", never as "none".
   *  Null means the server withheld clinical detail from this work type: say that, never "no allergies". */
  allergy_status?: AllergyStatus | null;
  pgx?: GeneResult[] | null;
  phone?: string | null;
  /** Front-desk details staff keep up to date (api/app/stay.py PROFILE_SPEC). */
  profile?: Record<string, string | string[]> | null;
}

/** The forms for a stay and for front-desk details, and what this work type may change (GET /api/stay/forms). */
export interface StayForms {
  stay: StepField[]; profile: StepField[]; visit_types: string[];
  can_edit_stay: boolean; can_edit_profile: boolean; can_see_patients: boolean;
}
export interface FulfilForm {
  fields: StepField[]; answers: Record<string, string | string[]>; stay_fields: StepField[];
  stay: Record<string, unknown>; bed: boolean; bed_for_later: boolean; kind?: string | null; fulfilled_by?: string | null; fulfilled_at?: string | null;
}

/** A gene result read from a lab report (api/app/pgx.py). HLA alleles are "positive"/"negative"; others a phenotype. */
export interface GeneResult { gene: string; result: string; diplotype?: string; source?: string; recorded_by?: string; recorded_at?: string }

export interface Encounter {
  id: number; patient_id: number; encounter_type: string; department: string; status: string;
  chief_complaint: string | null; triage_level: number | null; vitals: Vitals; bed_id: number | null; arrived_at: string;
  /** Room class, diet, meals, special care, extras and a bed held for later (api/app/stay.py). */
  stay?: Record<string, unknown> | null;
}

export interface Bed { id: number; ward: string; label: string; bed_type: string; status: string; patient_id: number | null }

export interface TaskStep { text: string; done: boolean }

export interface Task {
  id: number; encounter_id: number | null; title: string; department: string;
  assigned_role: string | null; assigned_agent: string | null; status: string; tier: Tier; depends_on: number[];
  payload?: {
    details?: string; priority?: "routine" | "urgent" | "stat"; requested_by?: string; from_tool?: string;
    /** To-do details the team keeps on the task (Task List). */
    note?: string; steps?: TaskStep[]; due_at?: string;
    /** Per person: who starred it, and whose My Day it is in (username to local date). */
    starred_by?: string[]; my_day?: Record<string, string>;
    /** What the receiving team arranged (POST /api/tasks/{id}/fulfil), and why HEAL raised a task by itself. */
    fulfil?: Record<string, string | string[]>; fulfilled_by?: string; fulfilled_at?: string;
    because?: string; requested_by_user?: string | null; answers?: Record<string, unknown>;
    /** A dose to give: the order it came from, whether pharmacy verified it, and where the supply comes from.
     *  `not_needed` closes the dose when the order was cancelled. It was never given. */
    approval_id?: number; verified?: boolean; supply_from?: string; not_needed?: boolean;
  };
  created_at?: string;
  /** When the status last changed: for a job in progress, when it was started. */
  updated_at?: string;
}

export interface Approval {
  id: number; patient_id: number | null; encounter_id: number | null; requested_by_agent: string;
  tool: string; action: string; payload: Record<string, any>; rationale: string | null;
  required_role: string; status: string; decided_by: string | null; decided_at: string | null; created_at: string;
  /** What the person wrote when they signed or rejected it. */ decision_note?: string | null;
  /** Re-run at read time for a medication order that is still live (api/app/schemas.py ApprovalOut).
   *  null or absent means HEAL has not re-checked this order: show "Not checked", never "clear". */
  safety?: OrderSafety | null;
}

/** The live re-check of a medicine already drafted or signed. `stale` = the record now gives a different dose. */
export interface OrderSafety {
  blocked: boolean; stale: boolean; reasons: string[]; checks: SafetyCheck[]; checked_at: string;
}

export interface Vitals { hr?: number; sbp?: number; dbp?: number; rr?: number; spo2?: number; temp?: number; pain?: number; gcs?: number }

export interface Tool {
  name: string; display_name: string; department: string; description: string; tier: Tier; approver_role: string | null;
}

export interface AuditEntry {
  id: number; ts: string; actor: string; actor_type: "human" | "agent" | "system"; role: string | null;
  action: string; entity: string | null; entity_id: number | null; tier: Tier | null; details: Record<string, any>;
}

export interface Drug {
  id: number; name: string; drug_class: string; route: string; frequency: string; unit: string;
  dose_per_kg: number | null; fixed_dose: number | null; max_single_dose: number; max_daily_dose: number | null;
  renal_egfr_threshold: number | null; renal_factor: number | null; allergy_group: string | null;
  /** Genes with a rule for this medicine, e.g. ["HLA-A*31:01"] (api/app/schemas.py DrugOut). */
  gene_rules?: string[];
  /** GET /api/formulary?patient_id=... only: this medicine checked against that patient. Null when the server did
   *  not check (no patient asked for, or a work type that may not see clinical data): that is "no hint", never
   *  "clear". `state` and `note` are already the loudest of the three checks, so read them, never work them out. */
  for_patient?: DrugForPatient | null;
}

export interface DrugForPatient { patient_id: number; checks: SafetyCheck[]; state: CheckState; note: string }

export interface StaffUser {
  id: number; username: string; display_name: string; title: string | null; role: string; active: boolean; last_login_at: string | null;
  /** Every work type this person may sign in as (their main role first). */
  work_types: string[];
  /** The name and character this person gave their agent. Null means the default. */
  agent_name?: string | null; agent_avatar?: string | null;
}

/** One work type a person can sign in as, with what the chooser needs to show it. */
export interface WorkTypeOption {
  role: string; display_name: string; department: string; summary: string | null; group: string | null; icon: string; color: string;
}

/** The signed-in person, and the work type chosen for this session. */
export interface Me extends Omit<StaffUser, "work_types"> {
  work_type: string | null;
  work_types: WorkTypeOption[];
}

export interface ToolParam { name: string; type: string; required: boolean; default: unknown }

export interface AgentTool {
  name: string; display_name: string; description: string; tier: Tier; approver_role: string | null;
  built: boolean; params: ToolParam[]; doc: string; uses: number; last_used: string | null;
}

export interface MyAgent {
  name: string; for: string; work_type: string; work_type_label: string; summary: string | null;
  team: { name: string; display_name: string; department: string; description: string; max_tier: Tier; enabled: boolean; tools: AgentTool[] }[];
  recent: { id: number; tool: string; agent: string; tier: Tier; ts: string; args: Record<string, unknown> }[];
}

export interface Note {
  id: number; encounter_id: number | null; department?: string | null; kind: string; title: string; body: string; drafted_by_agent: string | null;
  requested_by: string | null; status: "draft" | "signed"; signed_by: string | null; signed_at: string | null; created_at: string;
}

export interface Leaf {
  ref?: string; seq: number; intent: string; label: string; department?: string; agent?: string | null; tool?: string | null;
  tier: Tier; confidence?: number; verify?: boolean; status: string; summary: string; text?: string;
  patient_id?: number | null; patient?: string | null; encounter_id?: number | null; approval_id?: number | null;
  task_id?: number | null; note?: string | null; frame?: ChatFrame;
}

/** A field in a Chat form in the chat. */
export interface FrameField {
  name: string; label: string; type: "text" | "number" | "choice" | "choice_text" | "select"; required?: boolean;
  options?: string[]; unit?: string;
}

/** A small form Chat puts in the chat when it needs a pick, a few fields or a yes. */
export type ChatFrame =
  | { type: "confirm"; title: string; facts: [string, string][]; submit: string; tier?: Tier }
  | { type: "choose"; field: string; title: string; options: { value: number | string; label: string; hint?: string }[] }
  | { type: "patient"; field: string; title: string }
  | { type: "fields"; title: string; fields: FrameField[]; submit: string }
  | { type: "message"; title: string; submit: string; can_broadcast: boolean; patient_id: number | null;
      draft: { channel: string; target: string | null; priority: string; subject: string; body: string } }
  | { type: "actions"; title: string; options: { label: string; hint?: string; tool?: string | null; view?: string | null }[] };

/** A section of the shared knowledge base that an agent read before answering. */
export interface KnowledgeSource { id: string; doc: string; title: string; heading: string; sources: string }

export interface ChatMessage {
  id: number; author: "user" | "liaison"; text: string; created_at: string;
  data: { classifier?: string; status?: string; leaves?: Leaf[]; frame?: ChatFrame; sources?: KnowledgeSource[] };
}

/** One thing this person asked Chat (Liaison in the code) to do, with its status as it stands now. */
export interface LiaisonActivityItem {
  id: string; intent: string; label: string; text: string; summary: string; tier: Tier; status: string; asked_status: string;
  by: string | null; patient: string | null; mrn: string | null; patient_id?: number | null; encounter_id: number | null; role: string;
  link: { view: string; param?: string; label: string } | null; created_at: string; updated_at: string;
}

export interface ChatThread {
  id: string; role: string; user_name: string; focus_encounter_id: number | null;
  pending: { question: string } | null; messages: ChatMessage[];
}

export interface FolderLeaf {
  kind: string; id: string; ref?: number | string; title: string; detail?: string | null; status: string;
  tier?: Tier; by?: string | null; at?: string; flag?: boolean;
}

export interface Folder {
  root: { encounter_id: number; patient_id: number; mrn: string; name: string; status: string; department: string; arrived_at: string; complaint: string | null };
  branches: { key: string; label: string; icon: string; leaves: FolderLeaf[] }[];
}

/** One account's activity, for the administrator's Staff page. */
export interface StaffStat {
  id: number; username: string; display_name: string; role: string; active: boolean; online: boolean; online_as: string | null;
  last_login_at: string | null; actions_7d: number; actions_24h: number; sign_ins_7d: number; approvals_7d: number;
  tasks_done_7d: number; notes_signed: number; last_action_at: string | null; waiting_for_role: number;
}
export interface StaffStats {
  totals: { accounts: number; active: number; online: number; never_signed_in: number; disabled: number; actions_24h: number; password_views_7d: number };
  users: StaffStat[];
}

/** One medicine option on the precision card: the gene check verdict plus how similar patients did (api/app/precision.py). */
export interface PrecisionOption {
  drug: string; n: number; did_well: number | null; no_response: number | null; serious: number | null; serious_ci: [number, number];
  events: string[]; gene_verdict: "block" | "warn" | "info" | "ok"; gene_message: string | null;
  /** Genes, allergies and kidneys together: what this option is for this patient. */
  verdict: "block" | "warn" | "info" | "ok"; verdict_by: "genes" | "allergy" | "kidneys" | null;
  verdict_label: string; warnings: string[];
}

/** Genes, risk and similar patients for one patient on one card. Read only; the prescriber decides. */
export interface PrecisionCard {
  patient: { id: number; name: string; mrn: string; age: number | null; sex: string };
  encounter_id: number | null; complaint: string | null; condition: string | null;
  genes: { results: string[]; actionable: { gene: string; severity: string; drugs: string[]; alternatives: string[] }[]; missing: string[] };
  drug: { drug: string; verdict: string } | null;
  options: PrecisionOption[];
  risk: { name: string; value: string; tone: "ok" | "info" | "warn" | "critical"; note: string }[];
  next_calcs: { tool: string; label: string }[];
  evidence: { available: boolean; label: string; matched_on?: string[]; n?: number; caveats?: string[]; basis?: string;
    trace: { step: string; by?: string; result: string }[]; summary: string };
  lines: string[]; summary: string; advisory: string; sources: string[];
}

/** One event on a patient's timeline (api/app/timeline.py). */
export interface TimelineItem {
  at: string; kind: string; icon: string; title: string; detail: string | null; by: string | null;
  tone: "ok" | "info" | "warn" | "critical"; ref: number | null;
}

/** A gene result that changes prescribing (api/app/pgx.py actionable()). */
export interface GeneFinding { gene: string; severity: "block" | "warn" | string; drugs: string[]; alternatives: string[]; rules: string[] }
/** GET /api/pgx/alerts: patients whose genes change prescribing, and what HEAL has done about it. */
export interface GeneAlerts {
  alerts: { patient_id: number; name: string; mrn: string; items: GeneFinding[]; block: boolean }[];
  impact: { genotyped: number; actionable: number; pharmacy_alerts: number; unsafe_drafts_flagged: number; unsafe_drafts_stopped: number };
}
/** The three checks every medicine goes through, as data rather than prose (api/app/dosing.py DoseResult).
 *  Always all three, in this order. An absent list means the server has not told us: show "Not checked yet". */
export type CheckKey = "genes" | "kidneys" | "allergy";
export type CheckState =
  | "clear"        // checked, nothing to act on
  | "caution"      // checked, use with care
  | "blocked"      // do not give
  | "lowered"      // kidney dose cut
  | "not_checked"  // the data needed is missing
  | "no_rule"      // nothing to check for this medicine
  | "skipped";     // an earlier check already blocked it
export interface SafetyCheck { key: CheckKey; state: CheckState; note: string }

/** GET /api/formulary/{drug}/dose: the deterministic dose preview, gene, kidney and allergy checks included. */
export interface DosePreview {
  drug: string; dose: number | null; unit: string; route: string; frequency: string;
  contraindicated: boolean; warnings: string[]; steps: string[];
  checks?: SafetyCheck[];
}
