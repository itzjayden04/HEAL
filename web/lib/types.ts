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
    stub?: boolean;
    summary?: string;
    planned_agents?: [string, string, Tier][];
    planned_tools?: [string, Tier][];
  };
}

export interface Agent {
  name: string; display_name: string; department: string; description: string;
  max_tier: Tier; tools: string[]; enabled: boolean;
}

export interface Patient {
  id: number; mrn: string; full_name: string; date_of_birth: string; sex: string;
  weight_kg: number | null; egfr: number | null; allergies: string[];
}

export interface Encounter {
  id: number; patient_id: number; encounter_type: string; department: string; status: string;
  chief_complaint: string | null; triage_level: number | null; vitals: Vitals; bed_id: number | null; arrived_at: string;
}

export interface Bed { id: number; ward: string; label: string; bed_type: string; status: string; patient_id: number | null }

export interface Task {
  id: number; encounter_id: number | null; title: string; department: string;
  assigned_role: string | null; assigned_agent: string | null; status: string; tier: Tier; depends_on: number[];
}

export interface Approval {
  id: number; patient_id: number | null; encounter_id: number | null; requested_by_agent: string;
  tool: string; action: string; payload: Record<string, any>; rationale: string | null;
  required_role: string; status: string; decided_by: string | null; decided_at: string | null; created_at: string;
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
}
