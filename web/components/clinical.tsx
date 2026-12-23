"use client";
// Clinical building blocks shared by several screens.
import { Mascot } from "./buddy";
import { useState } from "react";
import { post } from "@/lib/api";
import { age, ago } from "@/lib/format";
import { ROLE_LABEL } from "@/lib/roles";
import { useHeal } from "@/lib/store";
import type { Approval, Patient, Vitals } from "@/lib/types";
import { BedPicker } from "./stay";
import { GeneChips, genesFor, useGeneAlerts } from "./genes";
import { AllergyChip, Avatar, Button, cx, ErrorNote, Icon, Pill, TierBadge, TRIAGE_NAME, TriagePill } from "./ui";

export function PatientLine({ p, sub, size = "md" }: { p?: Patient; sub?: React.ReactNode; size?: "sm" | "md" }) {
  const { go } = useHeal();
  if (!p) return <span className="text-muted">Unknown patient</span>;
  return (
    <button onClick={(e) => { e.stopPropagation(); go("patient", p.id); }} className="group flex min-w-0 max-w-full items-center gap-2.5 text-left">
      {size === "md" && <Avatar name={p.full_name} size={30} />}
      <span className="min-w-0">
        <span className="block truncate font-medium text-ink group-hover:text-primary">
          {p.full_name}
          <span className="ml-1.5 font-normal text-muted tnum">{age(p.date_of_birth)}{p.sex}</span>
        </span>
        <span className="block truncate text-[12px] text-muted tnum">{sub ?? p.mrn}</span>
      </span>
    </button>
  );
}

const VITALS: { key: keyof Vitals; label: string; unit: string; abnormal: (v: number) => boolean }[] = [
  { key: "hr", label: "Heart rate", unit: "bpm", abnormal: (v) => v > 100 || v < 50 },
  { key: "sbp", label: "Blood pressure", unit: "mmHg", abnormal: (v) => v < 100 || v > 180 },
  { key: "rr", label: "Resp rate", unit: "/min", abnormal: (v) => v > 20 || v < 10 },
  { key: "spo2", label: "SpO₂", unit: "%", abnormal: (v) => v < 94 },
  { key: "temp", label: "Temp", unit: "°C", abnormal: (v) => v >= 38 || v < 36 },
  { key: "gcs", label: "GCS", unit: "/15", abnormal: (v) => v < 15 },
  { key: "pain", label: "Pain", unit: "/10", abnormal: (v) => v >= 7 },
];

export function VitalsGrid({ vitals, cols = 4 }: { vitals: Vitals; cols?: 3 | 4 }) {
  return (
    <div className={cx("grid gap-2", cols === 4 ? "grid-cols-[repeat(auto-fill,minmax(124px,1fr))]" : "grid-cols-2 sm:grid-cols-3")}>
      {VITALS.map(({ key, label, unit, abnormal }) => {
        const v = vitals[key];
        const bad = v != null && abnormal(v);
        const value = key === "sbp" && v != null ? `${v}/${vitals.dbp ?? "–"}` : v ?? "–";
        return (
          <div key={key} className={cx("rounded-lg px-3 py-2.5", bad ? "bg-critical-bg" : "bg-canvas")}>
            <div className="flex items-center justify-between whitespace-nowrap text-[11px] text-muted">
              {label}
              {bad && <Icon name="arrow_outward" size={13} className="text-critical" />}
            </div>
            <div className="mt-0.5 flex items-baseline gap-1 whitespace-nowrap">
              <span className={cx("text-[18px] font-bold tracking-[-0.02em] tnum", bad ? "text-critical" : "text-ink")}>{value}</span>
              <span className="text-[11px] text-muted">{unit}</span>
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function describeApproval(a: Approval): { title: string; icon: string; kind: string } {
  const p = a.payload;
  switch (a.action) {
    case "medication_order":
      return p.contraindicated
        ? { title: `${p.drug} blocked`, icon: "block", kind: "Medication" }
        : { title: `${p.drug} ${p.dose} ${p.unit} ${p.route}, ${p.frequency}`, icon: "medication", kind: "Medication" };
    case "imaging_order":
      return { title: p.study, icon: "radiology", kind: "Imaging" };
    case "triage_level":
      return { title: `Triage level ${p.level}, ${TRIAGE_NAME[p.level]?.toLowerCase()}`, icon: "monitor_heart", kind: "Triage" };
    default:
      return { title: a.action.replace(/_/g, " "), icon: "smart_toy", kind: "Suggestion" };
  }
}

export function ApprovalCard({ a, compact = false, onDone }: { a: Approval; compact?: boolean; onDone?: () => void }) {
  const { role, persona, patient, reload, agents } = useHeal();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [open, setOpen] = useState(!compact);
  const d = describeApproval(a);
  const p = a.payload;
  const blocked = Boolean(p.contraindicated);
  const mine = a.required_role === role;
  const agent = agents.find((x) => x.name === a.requested_by_agent)?.display_name ?? a.requested_by_agent;
  const alerts = useGeneAlerts();
  const genes = a.action === "medication_order" ? genesFor(alerts, a.patient_id) : [];

  // The suggestion is a starting point: the person can pick another triage level or bed, or say why they reject it.
  const [level, setLevel] = useState<number | null>(a.action === "triage_level" ? Number(p.level) : null);
  const [bedId, setBedId] = useState<number | null>(a.action === "bed_assignment" ? Number(p.bed_id) : null);
  const [why, setWhy] = useState<string | null>(null);
  async function decide(decision: "approve" | "reject") {
    setBusy(true);
    setErr(null);
    const changes = decision !== "approve" ? null
      : a.action === "triage_level" && level !== Number(p.level) ? { level }
      : a.action === "bed_assignment" && bedId && bedId !== Number(p.bed_id) ? { bed_id: bedId } : null;
    try {
      await post(`/api/approvals/${a.id}/${decision}`, { decided_by: persona.name, role, changes, note: decision === "reject" ? why : null });
      await reload();
      onDone?.();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const decided = a.status !== "pending";
  return (
    <article className={cx(
      "animate-rise rounded-xl border bg-surface",
      decided ? "border-line" : blocked ? "border-critical-line" : "border-t2-line",
    )}>
      <div className={cx("rounded-t-xl px-4 py-3", decided ? "" : blocked ? "bg-critical-bg/60" : "bg-t2-bg/70")}>
        <div className="flex items-center justify-between gap-2 text-[12px] text-muted">
          <span className="flex min-w-0 items-center gap-1.5">
            <Mascot size={18} still />
            <span className="truncate">{agent} suggests</span>
          </span>
          <span className="flex items-center gap-2">
            <span className="tnum">{ago(a.created_at)}</span>
            {decided ? <Pill tone={a.status === "approved" ? "ok" : "critical"}>{a.status}</Pill> : <TierBadge tier="T2" short />}
          </span>
        </div>
        <div className="mt-1.5 flex items-start gap-2">
          <Icon name={d.icon} size={20} className={cx("mt-px", blocked ? "text-critical" : "text-ink-2")} />
          <div className="min-w-0">
            <h3 className={cx("text-title font-semibold", blocked && "text-critical")}>{d.title}</h3>
            <div className="mt-1"><PatientLine p={patient(a.patient_id)} size="sm" /></div>
            {genes.length > 0 && <GeneChips items={genes} detail className="mt-1.5" />}
          </div>
        </div>
      </div>

      <div className="space-y-3 px-4 py-3">
        {p.warnings?.length > 0 && (
          <p className="flex items-start gap-2 rounded-lg bg-critical-bg px-3 py-2 text-critical">
            <Icon name="warning" size={16} className="mt-px" fill />
            {p.warnings.join(" ")}
          </p>
        )}
        {a.action === "imaging_order" && p.reason && <p className="text-ink-2">{p.reason}</p>}
        {open && (p.steps || p.reasons) && (
          <div className="rounded-lg bg-canvas px-3 py-2.5">
            <p className="mb-1.5 flex items-center gap-1.5 text-label font-semibold uppercase text-faint">
              <Icon name="function" size={14} /> Deterministic rule {a.action === "triage_level" && <span className="normal-case tracking-normal">· score {p.score}</span>}
            </p>
            <ol className="space-y-1 text-[12.5px] text-ink-2">
              {(p.steps ?? p.reasons).map((s: string, i: number) => (
                <li key={s} className="flex gap-2"><span className="w-4 shrink-0 text-faint tnum">{i + 1}</span>{s}</li>
              ))}
              {p.reasons?.length === 0 && <li className="text-muted">All observations within normal limits.</li>}
            </ol>
          </div>
        )}
        {open && a.rationale && a.action !== "imaging_order" && (
          <p className="border-l-2 border-line pl-3 text-[12.5px] italic text-muted">{a.rationale}</p>
        )}
        {compact && (p.steps || p.reasons) && (
          <button onClick={() => setOpen(!open)} className="flex items-center gap-1 text-[12px] font-medium text-muted hover:text-ink">
            <Icon name={open ? "expand_less" : "expand_more"} size={16} /> {open ? "Hide" : "Show"} how this was worked out
          </button>
        )}
        {err && <ErrorNote error={err} />}

        {!decided && mine && a.action === "triage_level" && (
          <div>
            <p className="mb-1.5 text-[12px] font-medium text-ink-2">Level to confirm <span className="font-normal text-faint">(suggested {p.level})</span></p>
            <div className="grid grid-cols-5 gap-1.5">
              {[1, 2, 3, 4, 5].map((l) => (
                <button key={l} type="button" aria-pressed={level === l} onClick={() => setLevel(l)} title={TRIAGE_NAME[l]}
                  className={cx("fx-toggle rounded-[10px] border px-1 py-1.5 text-center", level === l ? "border-primary bg-primary-soft" : "border-line hover:border-line-strong")}>
                  <span className="block text-[15px] font-bold tnum">{l}</span><span className="block truncate text-[10px] text-muted">{TRIAGE_NAME[l]}</span>
                </button>
              ))}
            </div>
          </div>
        )}
        {!decided && mine && a.action === "bed_assignment" && (
          <BedPicker value={bedId} onChange={setBedId} patientId={a.patient_id} label="Bed to confirm" />
        )}
        {!decided && mine && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11.5px] text-faint">If you reject, why:</span>
            {["Not indicated", "Wrong patient", "Already done", "Will do it differently"].map((r) => (
              <button key={r} type="button" aria-pressed={why === r} onClick={() => setWhy(why === r ? null : r)}
                className={cx("rounded-full border px-2 py-0.5 text-[11.5px]", why === r ? "border-critical-line bg-critical-bg text-critical" : "border-line text-muted hover:text-ink")}>{r}</button>
            ))}
          </div>
        )}
        {!decided && (
          <div className="flex flex-wrap items-center gap-2 pt-1">
            {mine ? (
              <>
                <Button variant="primary" icon="check" disabled={busy || blocked} onClick={() => decide("approve")} title={blocked ? "A contraindicated suggestion cannot be approved" : undefined}>
                  {a.action === "triage_level" && level !== Number(p.level) ? `Approve as level ${level}` : a.action === "bed_assignment" && bedId !== Number(p.bed_id) ? "Approve with this bed" : "Approve"}
                </Button>
                <Button variant="ghost" disabled={busy} onClick={() => decide("reject")}>Reject</Button>
                {blocked && <span className="text-[12px] text-muted">Blocked by a safety check (gene, kidney or allergy). Reject and choose another drug.</span>}
              </>
            ) : (
              <span className="flex items-center gap-1.5 text-[12px] text-muted">
                <Icon name="hourglass_top" size={15} /> Waiting for {ROLE_LABEL[a.required_role] ?? a.required_role} sign-off
              </span>
            )}
          </div>
        )}
        {decided && a.decided_by && (
          <p className="text-[12px] text-muted">
            {a.status === "approved" ? "Approved" : "Rejected"} by {a.decided_by}{a.decided_at ? `, ${ago(a.decided_at)}` : ""}
          </p>
        )}
      </div>
    </article>
  );
}

export function PatientBanner({ p, extra, allergies = true }: { p: Patient; extra?: React.ReactNode; allergies?: boolean }) {
  return (
    <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
      <div className="flex items-center gap-3">
        <Avatar name={p.full_name} size={44} />
        <div>
          <h2 className="text-heading font-semibold tracking-[-0.015em]">
            {p.full_name} <span className="font-normal text-muted tnum">{age(p.date_of_birth)}{p.sex}</span>
          </h2>
          <p className="text-[12px] text-muted tnum">{p.mrn} · DOB {new Date(p.date_of_birth).toLocaleDateString("en-GB")}</p>
        </div>
      </div>
      {allergies && <AllergyChip allergies={p.allergies} />}
      {extra}
    </div>
  );
}

export { TriagePill };
