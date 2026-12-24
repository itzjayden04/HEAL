// When a reading is flagged, in one place. The chips, the grid, the graphs and the body map all read this.
import type { Vitals } from "./types";

export type VitalKey = Exclude<keyof Vitals, "dbp">;
export type VitalWay = "high" | "low" | null;
export interface VitalSpec {
  key: VitalKey; short: string; label: string; unit: string; chipUnit: string; icon: string;
  /** The limits outside which HEAL flags the reading, and the ends of the scale it is drawn on. */
  lo: number; hi: number; min: number; max: number; band: string;
  off: (v: number) => VitalWay;
}

export const VITAL: VitalSpec[] = [
  { key: "hr", short: "HR", label: "Heart rate", unit: "bpm", chipUnit: "", icon: "ecg_heart", lo: 50, hi: 100, min: 30, max: 160, band: "50–100", off: (v) => (v > 100 ? "high" : v < 50 ? "low" : null) },
  { key: "sbp", short: "BP", label: "Blood pressure", unit: "mmHg", chipUnit: "", icon: "blood_pressure", lo: 100, hi: 180, min: 60, max: 220, band: "100–180", off: (v) => (v > 180 ? "high" : v < 100 ? "low" : null) },
  { key: "rr", short: "RR", label: "Resp rate", unit: "/min", chipUnit: "", icon: "pulmonology", lo: 10, hi: 20, min: 4, max: 36, band: "10–20", off: (v) => (v > 20 ? "high" : v < 10 ? "low" : null) },
  { key: "spo2", short: "SpO₂", label: "SpO₂", unit: "%", chipUnit: "%", icon: "spo2", lo: 94, hi: 100, min: 80, max: 100, band: "94–100", off: (v) => (v < 94 ? "low" : null) },
  { key: "temp", short: "Temp", label: "Temp", unit: "°C", chipUnit: "°", icon: "thermostat", lo: 36, hi: 38, min: 34, max: 41, band: "36–37.9", off: (v) => (v >= 38 ? "high" : v < 36 ? "low" : null) },
  { key: "gcs", short: "GCS", label: "GCS", unit: "/15", chipUnit: "", icon: "neurology", lo: 15, hi: 15, min: 3, max: 15, band: "15", off: (v) => (v < 15 ? "low" : null) },
  { key: "pain", short: "Pain", label: "Pain", unit: "/10", chipUnit: "/10", icon: "sentiment_stressed", lo: 0, hi: 7, min: 0, max: 10, band: "0–6", off: (v) => (v >= 7 ? "high" : null) },
];
export const vital = (key: VitalKey) => VITAL.find((x) => x.key === key)!;

/** One recorded set: GET /api/encounters/{id}/vitals, oldest first. */
export interface VitalSet { at: string; by: string; vitals: Vitals }

/** Simplified NEWS2 from the latest vitals. Display only; the triage tool owns the real rule.
 *  A missing reading is never worth zero: without all five scored vitals there is no score at all, so nobody
 *  reads a calm "NEWS 0" for a patient nobody has measured. Consciousness is scored from GCS when it is on
 *  record (GCS under 15 scores 3, the NEWS2 value for anything below alert) and named as left out when it is not. */
export const SCORED: { key: keyof Vitals; label: string }[] = [
  { key: "rr", label: "breathing rate" }, { key: "spo2", label: "SpO2" }, { key: "sbp", label: "blood pressure" },
  { key: "hr", label: "pulse" }, { key: "temp", label: "temperature" },
];

export interface News {
  /** null when any scored vital is missing: there is no honest total to show. */
  score: number | null;
  /** The scored vitals with no reading on record, in plain words. */
  missing: string[];
  /** True when GCS was on record and consciousness is in the score. */
  consciousness: boolean;
}

export function news(v: Vitals): News {
  const missing = SCORED.filter((x) => v[x.key] == null).map((x) => x.label);
  const consciousness = v.gcs != null;
  if (missing.length) return { score: null, missing, consciousness };
  let s = 0;
  s += v.rr! <= 8 || v.rr! >= 25 ? 3 : v.rr! >= 21 ? 2 : v.rr! <= 11 ? 1 : 0;
  s += v.spo2! <= 91 ? 3 : v.spo2! <= 93 ? 2 : v.spo2! <= 95 ? 1 : 0;
  s += v.sbp! <= 90 || v.sbp! >= 220 ? 3 : v.sbp! <= 100 ? 2 : v.sbp! <= 110 ? 1 : 0;
  s += v.hr! <= 40 || v.hr! >= 131 ? 3 : v.hr! >= 111 ? 2 : v.hr! <= 50 || v.hr! >= 91 ? 1 : 0;
  s += v.temp! <= 35 ? 3 : v.temp! >= 39.1 ? 2 : v.temp! <= 36 || v.temp! >= 38.1 ? 1 : 0;
  if (consciousness) s += v.gcs! < 15 ? 3 : 0;
  return { score: s, missing, consciousness };
}
