"use client";
import { useEffect, useState } from "react";
import { post } from "@/lib/api";
import { age, ago, clock } from "@/lib/format";
import { useHeal } from "@/lib/store";
import type { Approval } from "@/lib/types";
import { PatientLine } from "../clinical";
import { AllergyChip, Button, Card, cx, Empty, ErrorNote, Field, Icon, inputCls, PageHeader, Pill, Segmented, Stat, StatGrid, TierBadge, TriagePill, tableCls } from "../ui";

function studyState(a: Approval) {
  if (a.payload.report) return { label: "Reported", tone: "ok" as const };
  if (a.status === "approved") return { label: "Ready to read", tone: "primary" as const };
  if (a.status === "pending") return { label: "Awaiting order", tone: "warn" as const };
  return { label: "Cancelled", tone: "neutral" as const };
}

export function RadiologyWorklist() {
  const { approvals, patient, encounters, go } = useHeal();
  const [f, setF] = useState<"open" | "all">("open");
  const studies = approvals.filter((a) => a.action === "imaging_order" && a.status !== "rejected")
    .sort((a, b) => Number(!!a.payload.report) - Number(!!b.payload.report) || +new Date(a.created_at) - +new Date(b.created_at));
  const rows = studies.filter((a) => f === "all" || !a.payload.report);
  const triage = (a: Approval) => encounters.find((e) => e.id === a.encounter_id)?.triage_level ?? null;

  return (
    <>
      <PageHeader eyebrow="Radiology" title="Worklist" info="Worklist" subtitle="Studies appear once the agent suggests them. You can read a study after a physician orders it."
        actions={<Segmented value={f} onChange={setF} options={[{ id: "open", label: "Open" }, { id: "all", label: "All" }]} />} />
      <StatGrid className="mb-5">
        <Stat weight="hero" label="Ready to read" hint="Approved studies with no report yet" value={studies.filter((a) => a.status === "approved" && !a.payload.report).length} icon="radiology" tone="warn" />
        <Stat label="Awaiting physician order" value={studies.filter((a) => a.status === "pending").length} icon="hourglass_top" />
        <Stat weight="minor" label="Reported" value={studies.filter((a) => a.payload.report).length} icon="task_alt" tone="ok" />
        <Stat label="High acuity" value={studies.filter((a) => (triage(a) ?? 9) <= 2).length} icon="emergency" tone="critical" />
      </StatGrid>
      <Card bodyClass="">
        {rows.length === 0 ? <Empty icon="radiology" title="Worklist clear">New imaging suggestions from the ED appear here.</Empty> : (
          <div className="overflow-x-auto">
            <table className={cx(tableCls, "min-w-[720px]")}>
              <thead>
                <tr>
                  <th>Acuity</th><th>Patient</th><th>Study</th>
                  <th>Clinical question</th><th>Requested</th><th>Status</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((a) => {
                  const s = studyState(a);
                  return (
                    <tr key={a.id} onClick={() => a.status === "approved" && go("reports", a.id)}
                      className={cx(a.status === "approved" ? "cursor-pointer hover:bg-canvas" : "opacity-70")}>
                      <td><TriagePill level={triage(a)} /></td>
                      <td><PatientLine p={patient(a.patient_id)} /></td>
                      <td className="font-medium">{a.payload.study}</td>
                      <td className="max-w-72 truncate text-muted" title={a.payload.reason}>{a.payload.reason}</td>
                      <td className="text-muted tnum">{clock(a.created_at)}</td>
                      <td><Pill tone={s.tone}>{s.label}</Pill></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}

const TEMPLATE = {
  findings: "No acute intracranial haemorrhage, mass effect or midline shift. Grey-white differentiation is preserved. Ventricles and sulci are age appropriate. No skull vault fracture.",
  impression: "No acute intracranial abnormality.",
};

export function RadiologyReport() {
  const { approvals, param, patient, encounters, persona, role, reload, go } = useHeal();
  const ready = approvals.filter((a) => a.action === "imaging_order" && a.status === "approved");
  const a = ready.find((x) => String(x.id) === param) ?? ready.find((x) => !x.payload.report) ?? ready[0];
  const [findings, setFindings] = useState("");
  const [impression, setImpression] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    setFindings(a?.payload.report?.findings ?? TEMPLATE.findings);
    setImpression(a?.payload.report?.impression ?? TEMPLATE.impression);
  }, [a?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!a) return (
    <>
      <PageHeader eyebrow="Radiology" title="Reports" info="Radiology report" />
      <Card><Empty icon="radiology" title="No studies ready" action={<Button onClick={() => go("worklist")}>Open worklist</Button>}>A study is ready once an ED physician approves the order.</Empty></Card>
    </>
  );
  const p = patient(a.patient_id)!;
  const enc = encounters.find((e) => e.id === a.encounter_id);
  const signed = a.payload.report;

  async function sign() {
    setBusy(true); setErr(null);
    try { await post(`/api/approvals/${a.id}/report`, { findings, impression, signed_by: persona.name, role }); await reload(); }
    catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  }

  return (
    <>
      <button onClick={() => go("worklist")} className="mb-4 flex items-center gap-1 text-[12px] font-medium text-muted hover:text-ink"><Icon name="arrow_back" size={15} /> Worklist</button>
      <div className="grid gap-5 xl:grid-cols-[1fr_440px]">
        <div className="overflow-hidden rounded-xl bg-[#0b0f14] text-slate-300 shadow-card">
          <div className="flex items-center justify-between border-b border-white/10 px-4 py-2.5 text-[12px]">
            <span className="font-mono">{p.full_name.toUpperCase()} · {p.mrn}</span>
            <span className="flex items-center gap-3 text-slate-500">
              {["contrast", "zoom_in", "straighten", "grid_view"].map((i) => <Icon key={i} name={i} size={17} />)}
            </span>
          </div>
          <div className="relative grid aspect-[4/3] place-items-center">
            <div className="h-[62%] aspect-[4/5] rounded-[48%] bg-[radial-gradient(ellipse_at_center,#4b5563_0%,#374151_40%,#1f2937_62%,#e5e7eb_64%,#9ca3af_67%,#0b0f14_70%)] opacity-80" />
            <span className="absolute bottom-3 left-4 font-mono text-[11px] text-slate-500">{a.payload.study} · W:80 L:40</span>
            <span className="absolute top-3 right-4 font-mono text-[11px] text-slate-500">Preview · connect PACS for real images</span>
          </div>
        </div>

        <Card bodyClass="p-5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-label font-semibold uppercase text-faint">Report</p>
              <h1 className="mt-1 text-heading font-semibold">{a.payload.study}</h1>
              <p className="mt-0.5 text-[12px] text-muted">{p.full_name}, {age(p.date_of_birth)}{p.sex} · ordered by {a.decided_by} {a.decided_at && ago(a.decided_at)}</p>
            </div>
            <TriagePill level={enc?.triage_level ?? null} />
          </div>
          <div className="mt-3 flex flex-wrap gap-2"><AllergyChip allergies={p.allergies} /></div>
          <div className="mt-4 rounded-lg bg-canvas px-3 py-2.5">
            <p className="text-label font-semibold uppercase text-faint">Clinical question</p>
            <p className="mt-0.5 text-ink-2">{a.payload.reason}</p>
          </div>

          <div className="mt-5 space-y-4">
            <div className="flex items-center justify-between">
              <p className="flex items-center gap-1.5 text-[12px] text-muted"><Icon name="edit_note" size={16} /> {signed ? "Signed report" : "Normal-study template. Edit before signing."}</p>
              <TierBadge tier="T3" />
            </div>
            <Field label="Findings"><textarea disabled={!!signed} rows={6} value={findings} onChange={(e) => setFindings(e.target.value)} className={cx(inputCls, "h-auto py-2 leading-6 disabled:bg-canvas")} /></Field>
            <Field label="Impression"><textarea disabled={!!signed} rows={2} value={impression} onChange={(e) => setImpression(e.target.value)} className={cx(inputCls, "h-auto py-2 font-medium leading-6 disabled:bg-canvas")} /></Field>
            {err && <ErrorNote error={err} />}
            {signed ? (
              <p className="flex items-center gap-2 rounded-lg bg-ok-bg px-3 py-2.5 text-ok"><Icon name="verified" size={18} /> Signed by {signed.signed_by} {ago(signed.signed_at)}</p>
            ) : (
              <div className="flex items-center justify-between gap-3 border-t border-line pt-4">
                <p className="text-[12px] text-muted">Signing is human only. No agent can sign a report.</p>
                <Button variant="primary" icon="draw" disabled={busy || !findings.trim() || !impression.trim() || role !== "radiologist"} onClick={sign}>{busy ? "Signing…" : "Sign report"}</Button>
              </div>
            )}
          </div>
        </Card>
      </div>
    </>
  );
}
