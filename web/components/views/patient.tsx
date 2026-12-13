"use client";
// Ask an agent from a patient's profile (components/views/profile.tsx): drafts a suggestion for sign-off.
import { useState } from "react";
import { post } from "@/lib/api";
import { useHeal } from "@/lib/store";
import { useApi } from "@/lib/useApi";
import type { Drug } from "@/lib/types";
import { Button, Card, ErrorNote, Field, Icon, inputCls, TierBadge } from "../ui";

export function AskAgent({ patientId, encounterId }: { patientId: number; encounterId: number }) {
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
