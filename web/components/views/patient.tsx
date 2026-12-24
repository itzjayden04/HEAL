"use client";
// Request imaging from a patient's profile (components/views/profile.tsx): drafts a suggestion for sign-off.
// Medicines are drafted from "Prescribe safely" (components/genes.tsx), which checks them first.
import { useState } from "react";
import { post } from "@/lib/api";
import { useHeal } from "@/lib/store";
import { Button, Card, ErrorNote, Icon, inputCls, TierBadge } from "../ui";

export function RequestImaging({ encounterId }: { encounterId: number }) {
  const { manifest, reload } = useHeal();
  const tools = manifest?.manifest.tools ?? [];
  const [study, setStudy] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  if (!tools.includes("imaging.suggest_order")) return null;

  async function run() {
    const s = study.trim();
    setBusy(true); setErr(null); setDone(null);
    try {
      await post("/api/agents/ed_scribe/tools/imaging.suggest_order", { args: { encounter_id: encounterId, study: s, reason: "Requested from the patient record." } });
      await reload();
      setDone(s); setStudy("");
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }

  return (
    <Card title="Request imaging" icon="radiology" subtitle="Drafted for you to sign" action={<TierBadge tier="T2" short />}>
      <div className="space-y-3">
        <div className="flex gap-2">
          <input value={study} onChange={(e) => setStudy(e.target.value)} placeholder="e.g. Chest X-ray PA" className={inputCls}
            onKeyDown={(e) => { if (e.key === "Enter" && study.trim() && !busy) run(); }} />
          <Button disabled={!study.trim() || busy} onClick={run}>Ask</Button>
        </div>
        {err && <ErrorNote error={err} />}
        {done && <p className="flex items-center gap-1.5 text-caption text-ok"><Icon name="check" size={15} /> {done} is waiting for sign-off.</p>}
      </div>
    </Card>
  );
}
