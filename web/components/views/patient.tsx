"use client";
import { useState } from "react";
import { post } from "@/lib/api";
import { ago, duration, minutesSince } from "@/lib/format";
import { DEPARTMENT_LABEL } from "@/lib/roles";
import { useHeal } from "@/lib/store";
import { useApi } from "@/lib/useApi";
import type { Drug } from "@/lib/types";
import { ApprovalCard, PatientBanner, VitalsGrid } from "../clinical";
import { CaseFolder } from "./folder";
import { Button, Card, cx, Empty, ErrorNote, Field, Icon, inputCls, KeyValue, StatusPill, TierBadge, TriagePill } from "../ui";

export function PatientDetail() {
  const { param, patient, encounters, approvals, tasks, bed, go } = useHeal();
  const p = patient(Number(param));
  if (!p) return <Empty icon="person_off" title="Patient not found" action={<Button onClick={() => go("home")}>Back</Button>} />;
  const enc = encounters.find((e) => e.patient_id === p.id);
  const suggestions = approvals.filter((a) => a.patient_id === p.id).sort((a, b) => +new Date(b.created_at) - +new Date(a.created_at));
  const work = tasks.filter((t) => enc && t.encounter_id === enc.id);
  const b = bed(enc?.bed_id);

  return (
    <>
      <button onClick={() => history.back()} className="mb-4 flex items-center gap-1 text-[12px] font-medium text-muted hover:text-ink">
        <Icon name="arrow_back" size={15} /> Back
      </button>
      <Card className="mb-5">
        <PatientBanner p={p} extra={enc && <span className="ml-auto"><TriagePill level={enc.triage_level} withLabel /></span>} />
        <dl className="mt-4 grid grid-cols-2 gap-4 border-t border-line pt-4 md:grid-cols-5">
          <KeyValue label="Location">{enc ? `${DEPARTMENT_LABEL[enc.department]}${b ? ` · ${b.label}` : ""}` : "Not in hospital"}</KeyValue>
          <KeyValue label="Reason">{enc?.chief_complaint ?? "–"}</KeyValue>
          <KeyValue label={enc?.encounter_type === "inpatient" ? "Admitted" : "Arrived"}>{enc ? <span className="tnum">{duration(minutesSince(enc.arrived_at))} ago</span> : "–"}</KeyValue>
          <KeyValue label="Weight"><span className="tnum">{p.weight_kg ?? "–"} kg</span></KeyValue>
          <KeyValue label="eGFR" info="eGFR"><span className={cx("tnum", (p.egfr ?? 99) < 30 && "font-semibold text-critical")}>{p.egfr ?? "–"} mL/min</span></KeyValue>
        </dl>
      </Card>

      <div className="grid gap-5 xl:grid-cols-[1fr_400px]">
        <div className="min-w-0 space-y-5">
          {enc && (
            <Card title="Vitals" icon="monitor_heart" subtitle={Object.keys(enc.vitals).length ? "Latest set" : "Not recorded yet"}>
              {Object.keys(enc.vitals).length ? <VitalsGrid vitals={enc.vitals} /> : <p className="text-muted">No vitals on file for this visit.</p>}
            </Card>
          )}
          <section>
            <h2 className="mb-3 text-title font-semibold">Agent suggestions</h2>
            {suggestions.length === 0 ? (
              <Card><p className="text-muted">No suggestions for this patient yet.</p></Card>
            ) : (
              <div className="space-y-3">{suggestions.map((a) => <ApprovalCard key={a.id} a={a} compact={a.status !== "pending"} />)}</div>
            )}
          </section>
        </div>

        <div className="space-y-5">
          {enc && <CaseFolder encounterId={enc.id} />}
          {enc && <AskAgent patientId={p.id} encounterId={enc.id} />}
          <Card title="Tasks and hand-offs" icon="checklist" bodyClass="px-4 pb-3">
            {work.length === 0 && <p className="pt-1 text-muted">No open work for this visit.</p>}
            <ul className="divide-y divide-line">
              {work.map((t) => (
                <li key={t.id} className="flex items-start gap-3 py-2.5">
                  <Icon name={t.status === "done" ? "check_circle" : t.status === "blocked" ? "lock" : "radio_button_unchecked"} size={18}
                    className={cx("mt-px", t.status === "done" ? "text-ok" : "text-faint")} fill={t.status === "done"} />
                  <span className="min-w-0 flex-1">
                    <span className={cx("block", t.status === "done" && "text-muted line-through")}>{t.title}</span>
                    <span className="text-[12px] text-muted">{DEPARTMENT_LABEL[t.department]} · {t.assigned_role?.replace("_", " ") ?? t.assigned_agent?.replace("_", " ")}</span>
                  </span>
                  <StatusPill status={t.status} />
                </li>
              ))}
            </ul>
          </Card>
          {suggestions.length > 0 && (
            <Card title="Timeline" icon="history" bodyClass="px-4 pb-4">
              <ol className="relative ml-1 space-y-3 border-l border-line pl-4">
                {suggestions.slice(0, 6).map((a) => (
                  <li key={a.id} className="relative">
                    <span className={cx("absolute top-1.5 -left-[20.5px] h-2 w-2 rounded-full ring-2 ring-surface", a.status === "approved" ? "bg-ok" : a.status === "rejected" ? "bg-critical" : "bg-t2-edge")} />
                    <p className="text-[12.5px]">{a.action.replace("_", " ")} {a.status === "pending" ? "suggested" : a.status}</p>
                    <p className="text-[11px] text-faint">{ago(a.decided_at ?? a.created_at)}{a.decided_by ? ` · ${a.decided_by}` : ""}</p>
                  </li>
                ))}
              </ol>
            </Card>
          )}
        </div>
      </div>
    </>
  );
}

function AskAgent({ patientId, encounterId }: { patientId: number; encounterId: number }) {
  const { manifest, reload } = useHeal();
  const tools = manifest?.manifest.tools ?? [];
  const { data: drugs } = useApi<Drug[]>(tools.includes("pharmacy.suggest_dose") ? "/api/formulary" : null);
  const [drug, setDrug] = useState("");
  const [study, setStudy] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  if (!tools.includes("pharmacy.suggest_dose") && !tools.includes("imaging.suggest_order")) return null;

  async function run(agent: string, tool: string, args: object, label: string) {
    setBusy(true); setErr(null); setDone(null);
    try {
      await post(`/api/agents/${agent}/tools/${tool}`, { args });
      await reload();
      setDone(label);
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }

  return (
    <Card title="Ask an agent" icon="auto_awesome" subtitle="Creates a suggestion for you to sign" action={<TierBadge tier="T2" short />}>
      <div className="space-y-4">
        {tools.includes("pharmacy.suggest_dose") && (
          <Field label="Dose from the formulary">
            <div className="flex gap-2">
              <select value={drug} onChange={(e) => setDrug(e.target.value)} className={inputCls}>
                <option value="">Choose a drug…</option>
                {drugs?.map((d) => <option key={d.id} value={d.name}>{d.name}</option>)}
              </select>
              <Button disabled={!drug || busy} onClick={() => run("pharmacy_agent", "pharmacy.suggest_dose", { patient_id: patientId, drug_name: drug, encounter_id: encounterId }, `${drug} dose`)}>Ask</Button>
            </div>
          </Field>
        )}
        {tools.includes("imaging.suggest_order") && (
          <Field label="Imaging study">
            <div className="flex gap-2">
              <input value={study} onChange={(e) => setStudy(e.target.value)} placeholder="e.g. Chest X-ray PA" className={inputCls} />
              <Button disabled={!study.trim() || busy} onClick={() => run("ed_scribe", "imaging.suggest_order", { encounter_id: encounterId, study: study.trim(), reason: "Requested from the patient record." }, study)}>Ask</Button>
            </div>
          </Field>
        )}
        {err && <ErrorNote error={err} />}
        {done && <p className="flex items-center gap-1.5 text-[12px] text-ok"><Icon name="check" size={15} /> Suggestion for {done} is waiting for sign-off.</p>}
      </div>
    </Card>
  );
}
