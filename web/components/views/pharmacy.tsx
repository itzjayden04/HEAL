"use client";
import { useEffect, useState } from "react";
import { api, post } from "@/lib/api";
import { ago } from "@/lib/format";
import { useHeal } from "@/lib/store";
import { patientOptions, Picker } from "../picker";
import { useApi } from "@/lib/useApi";
import type { Approval, DosePreview, Drug } from "@/lib/types";
import { describeApproval, OrderTrack, PatientBanner } from "../clinical";
import { CheckGrid, CheckRow, checkTone, doseChecks, GeneAlertStrip, GeneChips, geneFindingFor, genesFor, orderChecks, useGeneAlerts } from "../genes";
import { Button, Card, ChoiceList, cx, Empty, ErrorNote, Field, Icon, inputCls, KeyValue, PageHeader, Pill, SearchInput, Segmented, Skeleton, TierBadge, tableCls } from "../ui";

/** Blocked and out of date both mean the pharmacist cannot verify it: the server answers 409 either way.
 *  A cancelled order is dead, so it is said first: cancelling leaves the query on the order and never answers it,
 *  and nobody is waiting on the prescriber for it. */
function orderState(a: Approval) {
  if (a.status === "cancelled") return { label: "Cancelled", tone: "neutral" as const };
  if (a.payload.contraindicated || a.safety?.blocked) return { label: "Blocked", tone: "critical" as const };
  if (a.safety?.stale) return { label: "Out of date", tone: "critical" as const };
  // The dose already went in on the urgent exception. The queue says so instead of a plain "To verify".
  if (a.payload.given_unverified && !a.payload.verified_by) return { label: "Given before the check", tone: "critical" as const };
  if (a.payload.verified_by) return { label: "Verified", tone: "ok" as const };
  if (a.payload.query && !a.payload.query_reply) return { label: "Queried, waiting for doctor", tone: "warn" as const };
  if (a.status === "approved") return { label: "To verify", tone: "warn" as const };
  return { label: "Waiting for doctor’s signature", tone: "neutral" as const };
}

export function PharmacyVerify() {
  const { approvals, patient, param, go } = useHeal();
  // A dose given before the check comes first: it is the one thing the pharmacist has to see today. Cancelled
  // orders go last, and out of the open queue: nothing is left to do on them.
  const rank = (a: Approval) => (a.status === "cancelled" ? 5 : a.payload.given_unverified && !a.payload.verified_by ? -1 : a.payload.verified_by ? 4 : a.payload.contraindicated || a.safety?.blocked || a.safety?.stale ? 2 : a.payload.query && !a.payload.query_reply ? 3 : a.status === "approved" ? 0 : 1);
  const orders = approvals.filter((a) => a.action === "medication_order" && a.status !== "rejected")
    .sort((a, b) => rank(a) - rank(b) || +new Date(b.created_at) - +new Date(a.created_at));
  const open = (a: Approval) => !a.payload.verified_by && a.status !== "cancelled";
  const [f, setF] = useState<"todo" | "all">("todo");
  const shown = orders.filter((a) => f === "all" || open(a));
  const genes = useGeneAlerts();
  // The open order is held by id. A refresh never moves the panel to somebody else's order under the pharmacist's hand.
  const [picked, setPicked] = useState<number | null>(null);
  const chosen = param && /^\d+$/.test(param) ? Number(param) : picked;
  const first = shown[0]?.id;
  useEffect(() => { if (chosen == null && first != null) setPicked(first); }, [chosen, first]);
  const sel = orders.find((a) => a.id === chosen) ?? null;
  const moved = chosen != null && !sel;

  return (
    <>
      <PageHeader eyebrow="Pharmacy" title="Order verification" info="Verification" subtitle="Doses come from the hospital formulary. You check each one before it reaches the ward."
        actions={<Segmented value={f} onChange={setF} options={[{ id: "todo", label: "Open", count: orders.filter(open).length }, { id: "all", label: "All", count: orders.length }]} />} />
      <GeneAlertStrip title="Patients whose genes change prescribing" />
      <div className="grid gap-5 @4xl/page:grid-golden-list">
        <Card bodyClass="p-2" className="self-start">
          {shown.length === 0 && <Empty icon="medication" title="Queue clear" />}
          <ul className="space-y-1">
            {shown.map((a) => {
              const s = orderState(a);
              const d = describeApproval(a);
              const pat = patient(a.patient_id);
              const hit = geneFindingFor(genesFor(genes, a.patient_id), String(a.payload.drug ?? ""));
              const gene = orderChecks(a, hit, pat).find((c) => c.key === "genes")!;
              return (
                <li key={a.id}>
                  <button onClick={() => { setPicked(a.id); go("verify", a.id); }} className={cx("w-full rounded-lg border px-3 py-2.5 text-left", a.id === sel?.id ? "border-primary-line bg-primary-soft/60" : "border-transparent hover:bg-canvas")}>
                    <div className="flex items-start justify-between gap-2">
                      <span className="min-w-0 truncate font-medium">{pat?.full_name}</span>
                      <Pill tone={s.tone} className="shrink-0">{s.label}</Pill>
                    </div>
                    <p className={cx("mt-0.5 text-body", a.payload.contraindicated ? "text-critical" : "text-muted")}>{d.title}</p>
                    <span className={cx("mt-1 flex items-center gap-1 text-caption font-semibold", checkTone(gene))}>
                      <Icon name="genetics" size={13} />{gene.state === "clear" ? "No gene problem" : gene.state === "no_rule" ? "No gene rule for this medicine" : gene.state === "not_checked" ? "Genes not checked yet" : gene.state === "blocked" ? "Unsafe medicine blocked" : "Gene caution"}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </Card>
        {sel ? <OrderDetail key={sel.id} a={sel} />
          : moved ? <Card><Empty icon="medication" title="This order has moved on" >Someone else has dealt with it. Pick another order from the list.</Empty></Card>
          : <Card><Empty icon="medication" title="Nothing to verify" /></Card>}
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
  const geneHit = geneFindingFor(genes, String(pl.drug ?? ""));
  const checks = orderChecks(a, geneHit, p);
  const blocked = Boolean(pl.contraindicated) || Boolean(a.safety?.blocked) || checks.some((c) => c.state === "blocked");
  const stale = Boolean(a.safety?.stale);
  const intercepts: string[] = [
    ...(Array.isArray(pl.warnings) ? (pl.warnings as string[]) : []),
    ...(a.safety?.reasons ?? []).filter((r) => !(pl.warnings ?? []).includes(r)),
  ];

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
  const canAct = !pl.verified_by && a.status === "approved" && role === "pharmacist" && !blocked && !stale;

  return (
    <div className="min-w-0 space-y-5">
      <Card>
        <PatientBanner p={p} extra={<span className="ml-auto flex gap-4 text-caption text-muted tnum">
          <span>{p.weight_kg == null ? "Weight not recorded" : `${p.weight_kg} kg`}</span>
          <span className={cx((p.egfr ?? 99) < 30 && "font-semibold text-critical")}>{p.egfr == null ? "Kidney function not recorded" : `eGFR ${p.egfr}`}</span>
        </span>} />
        {genes.length > 0 && <GeneChips items={genes} detail className="mt-3" />}
      </Card>
      <Card bodyClass="p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-label font-semibold uppercase text-faint">Prescribed</p>
            <h2 className={cx("mt-1 text-heading font-semibold", blocked && "text-critical")}>
              {blocked ? "Unsafe medicine blocked" : `${pl.drug} ${pl.dose} ${pl.unit}`}
            </h2>
            {blocked ? <p className="font-medium text-critical">Do not give {pl.drug} to this patient.</p>
              : <p className="text-muted">{pl.route} · {pl.frequency}</p>}
          </div>
          <Pill tone={s.tone}>{s.label}</Pill>
        </div>
        {intercepts.length > 0 && (
          <div className="mt-4 flex items-start gap-3 rounded-xl border border-critical-line bg-critical-bg p-3.5 text-critical">
            <Icon name="gpp_bad" size={20} fill className="shrink-0" />
            <div><p className="font-semibold">Safety intercept</p>{intercepts.map((w) => <p key={w} className="mt-0.5">{w}</p>)}</div>
          </div>
        )}
        {stale && (
          <p className="mt-4 flex items-start gap-3 rounded-xl border border-t2-line bg-t2-bg p-3.5 font-semibold text-t2">
            <Icon name="error" size={20} fill className="shrink-0" />
            The record has changed since this was drafted, so the dose no longer matches. Query it with the prescriber.
          </p>
        )}
        <div className="mt-4"><CheckGrid checks={checks} /></div>
        <div className="mt-4"><OrderTrack a={a} /></div>
        <div className="mt-5 rounded-xl bg-canvas p-4">
          <p className="mb-2 flex items-center gap-1.5 text-label font-semibold uppercase text-faint"><Icon name="function" size={14} /> Dose calculation</p>
          <ol className="space-y-1.5">
            {pl.steps?.map((st: string, i: number) => (
              <li key={st} className="flex gap-3 text-ink-2"><span className="w-4 text-faint tnum">{i + 1}</span>{st}</li>
            ))}
          </ol>
        </div>
        {pl.cancelled && (
          <div className="mt-4 flex items-start gap-3 rounded-xl border border-line bg-well p-3.5">
            <Icon name="cancel" size={20} className="shrink-0 text-muted" />
            <div>
              <p className="font-medium">Cancelled by {pl.cancelled.by ?? "the prescriber"}{pl.cancelled.at ? `, ${ago(pl.cancelled.at)}` : ""}</p>
              <p className="mt-0.5 text-ink-2">{pl.cancelled.note ? pl.cancelled.note : "Nothing will be given. Nobody is waiting on an answer for it."}</p>
            </div>
          </div>
        )}
        {pl.query && !pl.verified_by && a.status !== "cancelled" && (
          <div className="mt-4 flex items-start gap-3 rounded-xl border border-t2-line bg-t2-bg p-3.5 text-t2">
            <Icon name="help" size={20} />
            <div><p className="font-medium">Queried by {pl.query.by} {ago(pl.query.at)}</p><p className="mt-0.5">{pl.query.reasons.join(", ")}{pl.query.note ? `. ${pl.query.note}` : ""}</p></div>
          </div>
        )}
        {/* The grouped background with white groups inside is the phone-settings pattern: the form reads as a
            short list of decisions rather than a wall of buttons, and the real action stays the loudest thing. */}
        {canAct && (
          <div className="mt-5 space-y-4 rounded-[14px] bg-canvas p-3">
            <ChoiceList label="Supply from" collapse options={choices?.supply_from ?? ["Main pharmacy"]}
              selected={supply ? [supply] : []} onPick={setSupply} />
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Supply for" hint="days, blank for inpatient stay">
                <input type="number" min={1} max={90} inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value)} placeholder="Whole stay" className={inputCls} />
              </Field>
              <Field label="Note for the ward"><input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Optional" className={inputCls} /></Field>
            </div>
            <ChoiceList label="Intervention" hint="Anything you changed or did. Leave blank if none."
              collapse multiple options={INTERVENTIONS} selected={steps} onPick={(o) => setSteps(flip(steps, o))} />
            {querying && (
              <ChoiceList label="Why you are querying it" tone="warn" multiple
                options={choices?.query_reasons ?? []} selected={reasons} onPick={(o) => setReasons(flip(reasons, o))} />
            )}
          </div>
        )}
        <dl className="mt-5 grid grid-cols-2 gap-4 sm:grid-cols-3">
          {pl.supply_from && <KeyValue label="Supply from">{pl.supply_from}{pl.days ? `, ${pl.days} days` : ""}</KeyValue>}
          {pl.interventions?.length > 0 && <KeyValue label="Intervention">{pl.interventions.join(", ")}</KeyValue>}
          <KeyValue label="Suggested by">Olive · Pharmacy</KeyValue>
          <KeyValue label="Signed by">{a.decided_by ?? "Not yet"}</KeyValue>
          <KeyValue label="Verified by">{pl.verified_by ?? "Not yet"}</KeyValue>
        </dl>
        {err && <div className="mt-4"><ErrorNote error={err} /></div>}
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
          <p className={cx("text-caption", blocked || stale ? "font-semibold text-critical" : "text-muted")}>
            {a.status === "cancelled" ? "This order was cancelled by the prescriber. Nothing will be given, and nothing is waiting on you."
              : pl.verified_by ? `Verified ${ago(pl.verified_at)}. The ward can give it.`
              : blocked ? "A blocked order cannot be verified. The prescriber should reject it and choose a safer medicine."
              : stale ? "An out of date order cannot be verified. Query it with the prescriber."
              : a.status === "pending" ? "A doctor has to sign this order first."
              : "Check the calculation, then verify."}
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
  const [preview, setPreview] = useState<DosePreview | null>(null);
  const [pErr, setPErr] = useState<string | null>(null);
  const rows = (data ?? []).filter((d) => !q || `${d.name} ${d.drug_class}`.toLowerCase().includes(q.toLowerCase()));
  // #formulary/<drug id> (from search) opens that drug.
  const drug = sel ?? (heal.view === "formulary" && heal.param ? rows.find((d) => String(d.id) === heal.param) : undefined) ?? rows[0];

  useEffect(() => {
    setPreview(null); setPErr(null);
    if (!drug || !pid) return;
    // A slow answer for the last medicine or patient must never land under the one on screen now.
    let live = true;
    api<DosePreview>(`/api/formulary/${encodeURIComponent(drug.name)}/dose?patient_id=${pid}`)
      .then((r) => { if (live) setPreview(r); })
      .catch((e) => { if (live) setPErr(e.message); });
    return () => { live = false; };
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
                    <td><p className="font-medium">{d.name}</p><p className="text-caption text-muted">{d.drug_class}</p></td>
                    <td><Pill>{d.route}</Pill></td>
                    <td className="text-ink-2 tnum">{d.fixed_dose != null ? `${d.fixed_dose} ${d.unit}` : `${d.dose_per_kg} ${d.unit}/kg`}</td>
                    <td className="text-ink-2 tnum">{d.max_single_dose} {d.unit}</td>
                    <td>
                      {/* Guards are facts about the rule, not an alarm about a patient, so they are all neutral. */}
                      <span className="flex flex-wrap gap-1">
                        {d.renal_egfr_threshold != null && <Pill>Kidneys</Pill>}
                        {d.allergy_group && <Pill>Allergy: {d.allergy_group}</Pill>}
                        {(d.gene_rules ?? []).map((g) => <Pill key={g}>Gene: {g}</Pill>)}
                        {d.renal_egfr_threshold == null && !d.allergy_group && !(d.gene_rules ?? []).length && <span className="text-caption text-muted">None</span>}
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
              <KeyValue label="Kidneys">{drug.renal_egfr_threshold != null ? (drug.renal_factor === 0 ? `Avoid below eGFR ${drug.renal_egfr_threshold}` : `×${drug.renal_factor} below eGFR ${drug.renal_egfr_threshold}`) : "No kidney rule"}</KeyValue>
              <KeyValue label="Allergy">{drug.allergy_group ?? "No allergy rule"}</KeyValue>
              <KeyValue label="Genes">{(drug.gene_rules ?? []).length ? drug.gene_rules!.join(", ") : "No gene rule"}</KeyValue>
            </dl>
            <div className="mt-5 border-t border-line pt-4">
              <Field label="Preview a dose for">
                <Picker value={pid} onChange={setPid} options={patientOptions(heal, "dosing")} placeholder="Choose a patient…" searchPlaceholder="Name or MRN" />
              </Field>
              {pErr && <div className="mt-3"><ErrorNote error={pErr} /></div>}
              {preview && (
                <div className={cx("mt-3 rounded-xl p-3.5", preview.contraindicated ? "bg-critical-bg" : "bg-canvas")}>
                  <p className={cx("text-heading font-semibold tnum", preview.contraindicated && "text-critical")}>
                    {preview.contraindicated ? "Do not give to this patient" : `${preview.dose} ${preview.unit}`}
                  </p>
                  {/* Every warning the engine sent is shown. None of them is dropped on the way to the screen. */}
                  {preview.warnings.length > 0 && (
                    <ul className="mt-2 space-y-1">
                      {preview.warnings.map((w) => (
                        <li key={w} className="flex items-start gap-1.5 text-body font-medium text-t2"><Icon name="error" size={15} className="mt-px shrink-0" fill />{w}</li>
                      ))}
                    </ul>
                  )}
                  <ul className="mt-2 space-y-1.5">
                    {doseChecks(preview, undefined, patients.find((x) => String(x.id) === pid)).map((c) => <li key={c.key}><CheckRow c={c} compact /></li>)}
                  </ul>
                  <ol className="mt-2 space-y-1 text-body text-ink-2">{preview.steps.map((s) => <li key={s}>{s}</li>)}</ol>
                  <p className="mt-2 text-caption text-muted">Preview only. Nothing is ordered.</p>
                </div>
              )}
            </div>
          </Card>
        )}
      </div>
    </>
  );
}
