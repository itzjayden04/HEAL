"use client";
import { useEffect, useState } from "react";
import { api, post } from "@/lib/api";
import { ago } from "@/lib/format";
import { useHeal } from "@/lib/store";
import { patientOptions, Picker } from "../picker";
import { useApi } from "@/lib/useApi";
import type { Approval, Drug } from "@/lib/types";
import { describeApproval, PatientBanner } from "../clinical";
import { GeneAlertStrip, GeneChips, geneNote, genesFor, useGeneAlerts } from "../genes";
import { Button, Card, Chip, ChipField, cx, Empty, ErrorNote, Field, Icon, inputCls, KeyValue, PageHeader, Pill, SearchInput, Segmented, Skeleton, TierBadge, tableCls } from "../ui";

function orderState(a: Approval) {
  if (a.payload.contraindicated) return { label: "Blocked", tone: "critical" as const };
  if (a.payload.verified_by) return { label: "Verified", tone: "ok" as const };
  if (a.status === "approved") return { label: "To verify", tone: "warn" as const };
  return { label: "Awaiting physician", tone: "neutral" as const };
}

export function PharmacyVerify() {
  const { approvals, patient, param, go } = useHeal();
  const rank = (a: Approval) => (a.payload.verified_by ? 3 : a.payload.contraindicated ? 2 : a.status === "approved" ? 0 : 1);
  const orders = approvals.filter((a) => a.action === "medication_order" && a.status !== "rejected")
    .sort((a, b) => rank(a) - rank(b) || +new Date(b.created_at) - +new Date(a.created_at));
  const [f, setF] = useState<"todo" | "all">("todo");
  const shown = orders.filter((a) => f === "all" || (!a.payload.verified_by));
  const sel = orders.find((a) => String(a.id) === param) ?? shown[0];
  const genes = useGeneAlerts();

  return (
    <>
      <PageHeader eyebrow="Pharmacy" title="Order verification" info="Verification" subtitle="Doses come from the formulary rules, never from the model. You check them before they reach the ward."
        actions={<Segmented value={f} onChange={setF} options={[{ id: "todo", label: "Open", count: orders.filter((a) => !a.payload.verified_by).length }, { id: "all", label: "All", count: orders.length }]} />} />
      <GeneAlertStrip title="Patients whose genes change prescribing" />
      <div className="grid gap-5 @4xl/page:grid-golden-list">
        <Card bodyClass="p-2" className="self-start">
          {shown.length === 0 && <Empty icon="medication" title="Queue clear" />}
          <ul className="space-y-1">
            {shown.map((a) => {
              const s = orderState(a);
              const d = describeApproval(a);
              const gene = geneNote(genesFor(genes, a.patient_id), a.payload.drug);
              const typed = (patient(a.patient_id)?.pgx ?? []).length > 0;
              return (
                <li key={a.id}>
                  <button onClick={() => go("verify", a.id)} className={cx("w-full rounded-lg border px-3 py-2.5 text-left", a.id === sel?.id ? "border-primary-line bg-primary-soft/60" : "border-transparent hover:bg-canvas")}>
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate font-medium">{patient(a.patient_id)?.full_name}</span>
                      <Pill tone={s.tone}>{s.label}</Pill>
                    </div>
                    <p className={cx("mt-0.5 truncate text-[12.5px]", a.payload.contraindicated ? "text-critical" : "text-muted")}>{d.title}</p>
                    <p className={cx("mt-1 flex items-center gap-1 text-[11.5px] font-semibold", gene ? (a.payload.contraindicated ? "text-critical" : "text-t2") : typed && genes ? "text-ok" : typed ? "text-muted" : "text-faint")}>
                      <Icon name="genetics" size={13} />{gene ?? (!typed ? "No gene results" : genes ? "No gene problem" : "Genes not checked yet")}
                    </p>
                  </button>
                </li>
              );
            })}
          </ul>
        </Card>
        {sel ? <OrderDetail key={sel.id} a={sel} /> : <Card><Empty icon="medication" title="Nothing to verify" /></Card>}
      </div>
    </>
  );
}

const INTERVENTIONS = ["Dose adjusted with prescriber", "Brand or generic swap", "Timing changed", "Counselled the patient",
  "Allergy checked again", "Level monitoring set up"];

function OrderDetail({ a }: { a: Approval }) {
  const { patient, persona, role, reload, go } = useHeal();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const p = patient(a.patient_id)!;
  const pl = a.payload;
  const s = orderState(a);
  const genes = genesFor(useGeneAlerts(), a.patient_id);

  const choices = useApi<{ supply_from: string[]; query_reasons: string[] }>("/api/pharmacy/choices").data;
  const [supply, setSupply] = useState("Main pharmacy");
  const [days, setDays] = useState<string>("");
  const [steps, setSteps] = useState<string[]>([]);
  const [querying, setQuerying] = useState(false);
  const [reasons, setReasons] = useState<string[]>([]);
  const [note, setNote] = useState("");
  const flip = (list: string[], v: string) => list.includes(v) ? list.filter((x) => x !== v) : [...list, v];

  async function verify() {
    setBusy(true); setErr(null);
    try {
      await post(`/api/approvals/${a.id}/verify`, { decided_by: persona.name, role, supply_from: supply,
        days: days ? Number(days) : null, interventions: steps, note: note.trim() || null });
      go("verify", a.id); await reload();
    } catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  }
  async function query() {
    setBusy(true); setErr(null);
    try { await post(`/api/approvals/${a.id}/query`, { reasons, note: note.trim() || null }); setQuerying(false); await reload(); }
    catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  }
  const canAct = !pl.verified_by && a.status === "approved" && role === "pharmacist" && !pl.contraindicated;

  return (
    <div className="min-w-0 space-y-5">
      <Card>
        <PatientBanner p={p} extra={<span className="ml-auto flex gap-4 text-[12px] text-muted tnum"><span>{p.weight_kg} kg</span><span className={cx((p.egfr ?? 99) < 30 && "font-semibold text-critical")}>eGFR {p.egfr}</span></span>} />
        {genes.length > 0 && <GeneChips items={genes} detail className="mt-3" />}
      </Card>
      <Card bodyClass="p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-label font-semibold uppercase text-faint">Prescribed</p>
            <h2 className={cx("mt-1 text-heading font-semibold", pl.contraindicated && "text-critical")}>
              {pl.contraindicated ? `${pl.drug}: do not give` : `${pl.drug} ${pl.dose} ${pl.unit}`}
            </h2>
            {!pl.contraindicated && <p className="text-muted">{pl.route} · {pl.frequency}</p>}
          </div>
          <Pill tone={s.tone}>{s.label}</Pill>
        </div>
        {pl.warnings?.length > 0 && (
          <div className="mt-4 flex items-start gap-3 rounded-xl border border-critical-line bg-critical-bg p-3.5 text-critical">
            <Icon name="gpp_bad" size={20} fill />
            <div><p>Safety intercept</p><p className="mt-0.5">{pl.warnings.join(" ")}</p></div>
          </div>
        )}
        <div className="mt-5 rounded-xl bg-canvas p-4">
          <p className="mb-2 flex items-center gap-1.5 text-label font-semibold uppercase text-faint"><Icon name="function" size={14} /> Dose calculation</p>
          <ol className="space-y-1.5">
            {pl.steps?.map((st: string, i: number) => (
              <li key={st} className="flex gap-3 text-ink-2"><span className="w-4 text-faint tnum">{i + 1}</span>{st}</li>
            ))}
          </ol>
        </div>
        {pl.query && !pl.verified_by && (
          <div className="mt-4 flex items-start gap-3 rounded-xl border border-t2-line bg-t2-bg p-3.5 text-t2">
            <Icon name="help" size={20} />
            <div><p className="font-medium">Queried by {pl.query.by} {ago(pl.query.at)}</p><p className="mt-0.5">{pl.query.reasons.join(", ")}{pl.query.note ? `. ${pl.query.note}` : ""}</p></div>
          </div>
        )}
        {canAct && (
          <div className="mt-5 space-y-4 rounded-xl border border-line p-4">
            <ChipField label="Supply from">
              {(choices?.supply_from ?? ["Main pharmacy"]).map((o) => <Chip key={o} on={supply === o} onClick={() => setSupply(o)}>{o}</Chip>)}
            </ChipField>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Supply for" hint="days, blank for inpatient stay">
                <input type="number" min={1} max={90} inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value)} placeholder="Whole stay" className={inputCls} />
              </Field>
              <Field label="Note for the ward"><input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Optional" className={inputCls} /></Field>
            </div>
            <ChipField label="Intervention" hint="Tick anything you changed or did. Leave blank if none.">
              {INTERVENTIONS.map((o) => <Chip key={o} on={steps.includes(o)} onClick={() => setSteps(flip(steps, o))}>{o}</Chip>)}
            </ChipField>
            {querying && (
              <ChipField label="Why you are querying it">
                {(choices?.query_reasons ?? []).map((o) => <Chip key={o} tone="warn" on={reasons.includes(o)} onClick={() => setReasons(flip(reasons, o))}>{o}</Chip>)}
              </ChipField>
            )}
          </div>
        )}
        <dl className="mt-5 grid grid-cols-2 gap-4 sm:grid-cols-3">
          {pl.supply_from && <KeyValue label="Supply from">{pl.supply_from}{pl.days ? `, ${pl.days} days` : ""}</KeyValue>}
          {pl.interventions?.length > 0 && <KeyValue label="Intervention">{pl.interventions.join(", ")}</KeyValue>}
          <KeyValue label="Suggested by">Olive · Pharmacy</KeyValue>
          <KeyValue label="Approved by">{a.decided_by ?? "Not yet"}</KeyValue>
          <KeyValue label="Verified by">{pl.verified_by ?? "Not yet"}</KeyValue>
        </dl>
        {err && <div className="mt-4"><ErrorNote error={err} /></div>}
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
          <p className="text-[12px] text-muted">
            {pl.verified_by ? `Verified ${ago(pl.verified_at)}. The ward can give it.` : pl.contraindicated ? "Blocked orders cannot be verified. The physician should reject it." : a.status === "pending" ? "A physician has to approve this order first." : "Check the calculation, then verify."}
          </p>
          {canAct && (
            <div className="flex flex-wrap gap-2">
              {querying ? (
                <>
                  <Button onClick={() => { setQuerying(false); setReasons([]); }}>Cancel</Button>
                  <Button icon="send" disabled={busy || reasons.length === 0} onClick={query}>{busy ? "Sending…" : "Send query to prescriber"}</Button>
                </>
              ) : (
                <>
                  <Button icon="help" onClick={() => setQuerying(true)}>Query it</Button>
                  <Button variant="primary" icon="verified" disabled={busy} onClick={verify}>{busy ? "Verifying…" : "Verify order"}</Button>
                </>
              )}
            </div>
          )}
        </div>
      </Card>
    </div>
  );
}

// ---------------------------------------------------------------- formulary
export function Formulary() {
  const { data, error } = useApi<Drug[]>("/api/formulary");
  const heal = useHeal();
  const { patients } = heal;
  const [q, setQ] = useState("");
  const [sel, setSel] = useState<Drug | null>(null);
  const [pid, setPid] = useState<string>("");
  const [preview, setPreview] = useState<{ dose: number | null; unit: string; steps: string[]; warnings: string[]; contraindicated: boolean } | null>(null);
  const [pErr, setPErr] = useState<string | null>(null);
  const rows = (data ?? []).filter((d) => !q || `${d.name} ${d.drug_class}`.toLowerCase().includes(q.toLowerCase()));
  // #formulary/<drug id> (from search) opens that drug.
  const drug = sel ?? (heal.view === "formulary" && heal.param ? rows.find((d) => String(d.id) === heal.param) : undefined) ?? rows[0];

  useEffect(() => {
    setPreview(null); setPErr(null);
    if (!drug || !pid) return;
    api<typeof preview>(`/api/formulary/${encodeURIComponent(drug.name)}/dose?patient_id=${pid}`).then(setPreview).catch((e) => setPErr(e.message));
  }, [drug, pid]);

  return (
    <>
      <PageHeader eyebrow="Pharmacy" title="Formulary" info="Formulary" subtitle="The rules every dose is calculated from. Your pharmacy owns these values." />
      {error && <ErrorNote error={error} />}
      <div className="grid gap-5 @4xl/page:grid-golden">
        <Card bodyClass="">
          <div className="border-b border-line p-3"><SearchInput value={q} onChange={setQ} placeholder="Search drug or class" /></div>
          {!data && <div className="space-y-2 p-4">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-9" />)}</div>}
          <div className="max-h-[calc(100dvh-300px)] overflow-auto scrollbar-thin">
            <table className={cx(tableCls, "min-w-[560px]")}>
              <thead className="sticky top-0 bg-surface">
                <tr>
                  <th>Drug</th><th>Route</th><th>Rule</th><th>Max</th><th>Guards</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((d) => (
                  <tr key={d.id} onClick={() => setSel(d)} className={cx("cursor-pointer", drug?.id === d.id ? "bg-primary-soft/60" : "hover:bg-canvas")}>
                    <td><p className="font-medium">{d.name}</p><p className="text-[12px] text-muted">{d.drug_class}</p></td>
                    <td><Pill>{d.route}</Pill></td>
                    <td className="text-ink-2 tnum">{d.fixed_dose != null ? `${d.fixed_dose} ${d.unit}` : `${d.dose_per_kg} ${d.unit}/kg`}</td>
                    <td className="text-ink-2 tnum">{d.max_single_dose} {d.unit}</td>
                    <td>
                      <span className="flex gap-1">
                        {d.renal_egfr_threshold != null && <Pill tone="info">Renal</Pill>}
                        {d.allergy_group && <Pill tone="critical">{d.allergy_group}</Pill>}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>

        {drug && (
          <Card title={drug.name} subtitle={`${drug.drug_class} · ${drug.route} · ${drug.frequency}`} className="self-start" action={<TierBadge tier="T0" short />}>
            <dl className="grid grid-cols-2 gap-4 pt-1">
              <KeyValue label="Dose rule">{drug.fixed_dose != null ? `${drug.fixed_dose} ${drug.unit} fixed` : `${drug.dose_per_kg} ${drug.unit}/kg`}</KeyValue>
              <KeyValue label="Max single">{drug.max_single_dose} {drug.unit}</KeyValue>
              <KeyValue label="Max daily">{drug.max_daily_dose ? `${drug.max_daily_dose} ${drug.unit}` : "–"}</KeyValue>
              <KeyValue label="Renal">{drug.renal_egfr_threshold != null ? (drug.renal_factor === 0 ? `Avoid < ${drug.renal_egfr_threshold}` : `×${drug.renal_factor} < ${drug.renal_egfr_threshold}`) : "None"}</KeyValue>
            </dl>
            <div className="mt-5 border-t border-line pt-4">
              <Field label="Preview a dose for">
                <Picker value={pid} onChange={setPid} options={patientOptions(heal, "dosing")} placeholder="Choose a patient…" searchPlaceholder="Name or MRN" />
              </Field>
              {pErr && <div className="mt-3"><ErrorNote error={pErr} /></div>}
              {preview && (
                <div className={cx("mt-3 rounded-xl p-3.5", preview.contraindicated ? "bg-critical-bg" : "bg-canvas")}>
                  <p className={cx("text-[20px] font-semibold tnum", preview.contraindicated && "text-critical")}>
                    {preview.contraindicated ? "Contraindicated" : `${preview.dose} ${preview.unit}`}
                  </p>
                  <ol className="mt-2 space-y-1 text-[12.5px] text-ink-2">{preview.steps.map((s) => <li key={s}>{s}</li>)}</ol>
                  <p className="mt-2 text-[11px] text-muted">Preview only. Nothing is ordered.</p>
                </div>
              )}
            </div>
          </Card>
        )}
      </div>
    </>
  );
}
