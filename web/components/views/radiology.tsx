"use client";
import { useEffect, useState } from "react";
import { post } from "@/lib/api";
import { age, ago, clock } from "@/lib/format";
import { useHeal } from "@/lib/store";
import type { Approval } from "@/lib/types";
import { PatientLine } from "../clinical";
import { AllergyChip, Button, Card, Chip, ChipField, cx, Empty, ErrorNote, Field, Figures, Icon, inputCls, PageHeader, Pill, Segmented, TierBadge, TriagePill, tableCls } from "../ui";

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
      <Figures items={[
        { label: "Ready to read", value: studies.filter((a) => a.status === "approved" && !a.payload.report).length, tone: "warn", hint: "Ordered, no report yet" },
        { label: "Waiting for a physician's order", value: studies.filter((a) => a.status === "pending").length },
        { label: "Reported", value: studies.filter((a) => a.payload.report).length },
        { label: "Triage 1 or 2", value: studies.filter((a) => (triage(a) ?? 9) <= 2).length, tone: "critical" },
      ]} />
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
                      {/* A real button, so a keyboard can open the report. The row click still works. */}
                      <td className="font-medium">
                        {a.status === "approved"
                          ? <button type="button" onClick={(ev) => { ev.stopPropagation(); go("reports", a.id); }} className="rounded text-left font-medium hover:underline">{a.payload.study}</button>
                          : a.payload.study}
                      </td>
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

/** Normal-study templates by study, as on a reporting system. The radiologist picks one (or starts blank) and edits it. */
const TEMPLATES: Record<string, { match: RegExp; findings: string; impression: string }> = {
  "CT head": { match: /ct.*(head|brain)/i,
    findings: "No acute intracranial haemorrhage, mass effect or midline shift. Grey-white differentiation is preserved. Ventricles and sulci are age appropriate. No skull vault fracture.",
    impression: "No acute intracranial abnormality." },
  "Chest X-ray": { match: /(chest|cxr)/i,
    findings: "Lungs are clear. No focal consolidation, pleural effusion or pneumothorax. Heart size is normal. Mediastinal contours are unremarkable. No acute bony abnormality.",
    impression: "No acute cardiopulmonary abnormality." },
  "CT abdomen and pelvis": { match: /ct.*(abdo|pelvi)/i,
    findings: "Liver, spleen, pancreas, adrenals and kidneys are unremarkable. No free fluid or free gas. Bowel calibre is normal. Appendix is normal. No lymphadenopathy.",
    impression: "No acute abdominal or pelvic abnormality." },
  "Ultrasound abdomen": { match: /(us|ultrasound).*abdo/i,
    findings: "Liver is normal in size and echotexture. Gallbladder is thin walled with no stones. Common bile duct is not dilated. Both kidneys are normal in size with no hydronephrosis.",
    impression: "Normal abdominal ultrasound." },
  "X-ray limb": { match: /(x-?ray|xr).*(wrist|hand|ankle|foot|knee|hip|elbow|shoulder|limb|leg|arm)/i,
    findings: "No acute fracture or dislocation. Joint spaces are preserved. Soft tissues are unremarkable.",
    impression: "No acute bony injury." },
  "MRI brain": { match: /mri.*(head|brain)/i,
    findings: "No restricted diffusion to suggest acute infarct. No mass, haemorrhage or hydrocephalus. No abnormal enhancement.",
    impression: "No acute intracranial abnormality." },
  Blank: { match: /$^/, findings: "", impression: "" },
};
const templateFor = (study?: string) => Object.keys(TEMPLATES).find((k) => TEMPLATES[k].match.test(study ?? "")) ?? "Blank";
const RESULTS = ["Normal", "Abnormal, routine", "Abnormal, urgent", "Critical, phoned through"];
const CONTRAST = ["None", "IV", "Oral", "IV and oral"];

export function RadiologyReport() {
  const { approvals, param, patient, encounters, persona, role, reload, go } = useHeal();
  const ready = approvals.filter((a) => a.action === "imaging_order" && a.status === "approved");
  // The open study is pinned once. Recomputing "the first one in the list" on every 15 second refresh moved
  // the report out from under the radiologist, so the next click signed a different patient's study.
  const [chosen, setChosen] = useState<number | null>(param ? Number(param) : null);
  useEffect(() => { if (param) setChosen(Number(param)); }, [param]);
  useEffect(() => {
    if (chosen != null || !ready.length) return;
    setChosen((ready.find((x) => !x.payload.report) ?? ready[0]).id);
  }, [chosen, ready]);
  const a = ready.find((x) => x.id === chosen);
  const moved = chosen != null && !a;
  const [findings, setFindings] = useState("");
  const [impression, setImpression] = useState("");
  const [template, setTemplate] = useState("Blank");
  const [comparison, setComparison] = useState("None available");
  const [contrast, setContrast] = useState("None");
  const [result, setResult] = useState("Normal");
  const [told, setTold] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    const r = a?.payload.report;
    const t = r?.template ?? templateFor(a?.payload.study);
    setTemplate(t);
    setFindings(r?.findings ?? TEMPLATES[t].findings);
    setImpression(r?.impression ?? TEMPLATES[t].impression);
    setComparison(r?.comparison ?? "None available"); setContrast(r?.contrast ?? "None");
    setResult(r?.result ?? "Normal"); setTold(r?.told ?? "");
  }, [a?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  function pickTemplate(t: string) {
    setTemplate(t); setFindings(TEMPLATES[t].findings); setImpression(TEMPLATES[t].impression);
  }

  if (!a) return (
    <>
      <PageHeader eyebrow="Radiology" title="Reports" info="Radiology report" />
      <Card>
        {moved
          ? <Empty icon="swap_horiz" title="This study has moved on" action={<Button variant="primary" onClick={() => { setChosen(null); go("worklist"); }}>Open worklist</Button>}>
              Someone else reported it, or the order changed. Nothing was signed here. Pick the next study yourself.
            </Empty>
          : <Empty icon="radiology" title="No studies ready" action={<Button onClick={() => go("worklist")}>Open worklist</Button>}>A study is ready once an ED physician approves the order.</Empty>}
      </Card>
    </>
  );
  const p = patient(a.patient_id)!;
  const enc = encounters.find((e) => e.id === a.encounter_id);
  const signed = a.payload.report;
  // Someone else can sign this study while this form is open. Their report is the record from that moment,
  // so the fields show theirs, never the text typed here under their name. The server refuses a second
  // signature, so the form is read-only from then on.
  const show = signed
    ? { template: signed.template ?? template, findings: signed.findings ?? "", impression: signed.impression ?? "",
        comparison: signed.comparison ?? "None available", contrast: signed.contrast ?? "None",
        result: signed.result ?? "Normal", told: signed.told ?? "" }
    : { template, findings, impression, comparison, contrast, result, told };
  const mineLost = Boolean(signed) && signed.signed_by !== persona.name
    && ((findings.trim() && findings.trim() !== (signed.findings ?? "").trim()) || (impression.trim() && impression.trim() !== (signed.impression ?? "").trim()));

  const id = a.id;
  async function sign() {
    setBusy(true); setErr(null);
    try {
      await post(`/api/approvals/${id}/report`, { findings, impression, signed_by: persona.name, role, template,
        comparison, contrast, result, told: told.trim() || null });
      await reload();
    }
    catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  }

  return (
    <>
      <button onClick={() => go("worklist")} className="mb-4 flex items-center gap-1 text-caption font-medium text-muted hover:text-ink"><Icon name="arrow_back" size={15} /> Worklist</button>
      <div className="grid gap-5 @4xl/page:grid-golden">
        <div className="overflow-hidden rounded-xl bg-[#0b0f14] text-slate-300 shadow-card">
          <div className="flex items-center justify-between border-b border-white/10 px-4 py-2.5 text-caption">
            <span className="font-mono">{p.full_name.toUpperCase()} · {p.mrn}</span>
            <span className="flex items-center gap-3 text-slate-500">
              {["contrast", "zoom_in", "straighten", "grid_view"].map((i) => <Icon key={i} name={i} size={17} />)}
            </span>
          </div>
          <div className="relative grid aspect-[4/3] place-items-center">
            <div className="h-[62%] aspect-[4/5] rounded-[48%] bg-[radial-gradient(ellipse_at_center,#4b5563_0%,#374151_40%,#1f2937_62%,#e5e7eb_64%,#9ca3af_67%,#0b0f14_70%)] opacity-80" />
            <span className="absolute bottom-3 left-4 font-mono text-caption text-slate-500">{a.payload.study} · W:80 L:40</span>
            <span className="absolute top-3 right-4 font-mono text-caption text-slate-500">Preview · connect PACS for real images</span>
          </div>
        </div>

        <Card bodyClass="p-5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-label font-semibold uppercase text-faint">Report</p>
              <h1 className="mt-1 text-heading font-semibold">{a.payload.study}</h1>
              <p className="mt-0.5 text-caption text-muted">{p.full_name}, {age(p.date_of_birth)}{p.sex} · ordered by {a.decided_by} {a.decided_at && ago(a.decided_at)}</p>
            </div>
            <TriagePill level={enc?.triage_level ?? null} />
          </div>
          <div className="mt-3 flex flex-wrap gap-2"><AllergyChip allergies={p.allergies} status={p.allergy_status} /></div>
          <div className="mt-4 rounded-lg bg-canvas px-3 py-2.5">
            <p className="text-label font-semibold uppercase text-faint">Clinical question</p>
            <p className="mt-0.5 text-ink-2">{a.payload.reason}</p>
          </div>

          <div className="mt-5 space-y-4">
            <div className="flex items-center justify-between">
              <p className="flex items-center gap-1.5 text-caption text-muted"><Icon name="edit_note" size={16} /> {signed ? "Signed report" : "Pick a template, then edit before signing."}</p>
              <TierBadge tier="T3" />
            </div>
            <div className="grid gap-3 @lg/page:grid-cols-2">
              <Field label="Template">
                <select disabled={!!signed} value={show.template} onChange={(e) => pickTemplate(e.target.value)} className={inputCls}>
                  {Object.keys(TEMPLATES).map((t) => <option key={t}>{t}</option>)}
                </select>
              </Field>
              <Field label="Compared with">
                <input disabled={!!signed} value={show.comparison} onChange={(e) => setComparison(e.target.value)} list="rad-comparison" className={inputCls} />
                <datalist id="rad-comparison"><option value="None available" /><option value="Prior study, same site" /><option value="Prior study, other site" /></datalist>
              </Field>
            </div>
            <ChipField label="Contrast">
              {CONTRAST.map((c) => <Chip key={c} on={show.contrast === c} disabled={!!signed} onClick={() => setContrast(c)}>{c}</Chip>)}
            </ChipField>
            <Field label="Findings"><textarea disabled={!!signed} rows={6} value={show.findings} onChange={(e) => setFindings(e.target.value)} className={cx(inputCls, "h-auto py-2 leading-6 disabled:bg-canvas")} /></Field>
            <Field label="Impression"><textarea disabled={!!signed} rows={2} value={show.impression} onChange={(e) => setImpression(e.target.value)} className={cx(inputCls, "h-auto py-2 font-medium leading-6 disabled:bg-canvas")} /></Field>
            <ChipField label="Result" hint="Urgent and critical results go straight to the ordering doctor, and to their team as a task.">
              {RESULTS.map((r) => <Chip key={r} on={show.result === r} disabled={!!signed} tone={r.startsWith("Critical") ? "critical" : r.includes("urgent") ? "warn" : undefined} onClick={() => setResult(r)}>{r}</Chip>)}
            </ChipField>
            {show.result.startsWith("Critical") && (
              <Field label="Who you told, and when"><input disabled={!!signed} value={show.told} onChange={(e) => setTold(e.target.value)} placeholder="Dr Aisyah, ED, 14:20" className={inputCls} /></Field>
            )}
            {err && <ErrorNote error={err} />}
            {signed ? (
              <>
                <p className="flex items-center gap-2 rounded-lg bg-ok-bg px-3 py-2.5 text-ok"><Icon name="verified" size={18} /> Signed by {signed.signed_by} {ago(signed.signed_at)}{signed.result ? ` · ${signed.result}` : ""}</p>
                {mineLost && (
                  <p role="alert" className="flex items-start gap-2 rounded-lg border border-t2-line bg-t2-bg px-3 py-2.5 text-t2">
                    <Icon name="info" size={17} className="mt-px" />
                    <span>{signed.signed_by} signed this study while you were writing. What you see above is their report, not your draft, and your text was not sent.</span>
                  </p>
                )}
              </>
            ) : (
              <div className="flex items-center justify-between gap-3 border-t border-line pt-4">
                <p className="text-caption text-muted">Signing is human only. No agent can sign a report.</p>
                <Button variant="primary" icon="draw" disabled={busy || !findings.trim() || !impression.trim() || role !== "radiologist" || (result.startsWith("Critical") && !told.trim())} onClick={sign}>{busy ? "Signing…" : "Sign report"}</Button>
              </div>
            )}
          </div>
        </Card>
      </div>
    </>
  );
}
