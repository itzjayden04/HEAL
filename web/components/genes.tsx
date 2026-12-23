"use client";
// Precision prescribing building blocks: the safety strip, gene chips, the "Prescribe safely" check, the gene alert
// strip on overviews and the impact numbers. Every verdict comes from the backend's deterministic rules
// (app/pgx.py, app/dosing.py); nothing here decides anything clinical.
import { useEffect, useState } from "react";
import { api, post } from "@/lib/api";
import { age } from "@/lib/format";
import { useHeal } from "@/lib/store";
import { useApi } from "@/lib/useApi";
import type { DosePreview, Drug, Encounter, GeneAlerts, GeneFinding, Patient, Vitals } from "@/lib/types";
import { AllergyChip, Button, Card, cx, ErrorNote, Icon, IconTile, Info, Pill, Stat, TierBadge } from "./ui";

// ---------------------------------------------------------------- data
let cache: { key: string; at: number; p: Promise<GeneAlerts>; data?: GeneAlerts } | null = null;

/** Gene alerts for the whole hospital, shared by every screen. Refreshes when a gene result or a draft changes.
 *  Returns null while loading or when the request fails (it is tried again every 15 s). Null means "not checked", never
 *  "no problem": callers hide, or say so. The last answer is reused when moving between screens, so nothing flickers. */
export function useGeneAlerts(): GeneAlerts | null {
  const { patients, approvals } = useHeal();
  const key = `${patients.map((p) => (p.pgx ?? []).length).join("")}|${approvals.filter((a) => a.action === "medication_order").map((a) => a.status[0]).join("")}`;
  const [data, setData] = useState<GeneAlerts | null>(() => cache?.data ?? null);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    let live = true;
    let again: ReturnType<typeof setTimeout> | undefined;
    if (!cache || cache.key !== key || Date.now() - cache.at > 60_000) {
      const p = api<GeneAlerts>("/api/pgx/alerts");
      const entry: NonNullable<typeof cache> = { key, at: Date.now(), p, data: cache?.data };
      cache = entry;
      p.then((d) => { entry.data = d; }).catch(() => { if (cache === entry) cache = null; });
    }
    cache.p.then((d) => { if (live) setData(d); }).catch(() => { if (live) again = setTimeout(() => setTries((n) => n + 1), 15_000); });
    return () => { live = false; clearTimeout(again); };
  }, [key, tries]);
  return data;
}

export function genesFor(alerts: GeneAlerts | null, patientId: number | null | undefined): GeneFinding[] {
  return alerts?.alerts.find((a) => a.patient_id === patientId)?.items ?? [];
}

// ---------------------------------------------------------------- chips
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** "CYP2D6 *1/*2xN ultrarapid metabolizer" -> gene CYP2D6, call Ultrarapid, diplotype *1/*2xN.
 *  "HLA-B*15:02 positive" -> gene HLA-B*15:02, call Positive. */
function splitGene(label: string) {
  const [gene, ...rest] = label.split(/\s+/);
  const diplotype = rest.find((t) => t.startsWith("*")) ?? "";
  const call = rest.filter((t) => t !== diplotype && t.toLowerCase() !== "metabolizer" && t.toLowerCase() !== "metaboliser").join(" ");
  return { gene, diplotype, call: cap(call || "Result on file") };
}

export type GeneTone = "block" | "warn" | "ok" | "none";
const RULE: Record<GeneTone, string> = { block: "bg-critical", warn: "bg-t2-edge", ok: "bg-ok", none: "bg-line-strong" };
const CALL: Record<GeneTone, string> = { block: "text-critical", warn: "text-t2", ok: "text-ok", none: "text-muted" };

/** A gene result set like a line on a lab report: a severity rule, the gene, the call, then optional extras
 *  (diplotype, what it means). Red rule = avoid a drug, amber = use with care, green = no problem, grey = no result. */
export function GeneTag({ label, tone, call, diplotype = true, note, title }: {
  label: string; tone: GeneTone; call?: string; diplotype?: boolean; note?: React.ReactNode; title?: string;
}) {
  const g = splitGene(label);
  return (
    <span title={title ?? label} className="inline-flex min-h-6 max-w-full items-stretch overflow-hidden whitespace-nowrap rounded-[6px] bg-well text-[12px] leading-6">
      <span aria-hidden className={cx("w-[3px] shrink-0", RULE[tone])} />
      <span className="pr-1.5 pl-2 font-semibold tracking-[-0.01em] text-ink">{g.gene}</span>
      <span className={cx("pr-2 font-medium", CALL[tone])}>{call ?? g.call}</span>
      {diplotype && g.diplotype && <span className="border-l border-line px-2 font-mono text-[11px] text-muted">{g.diplotype}</span>}
      {note && <span className="min-w-0 whitespace-normal border-l border-line px-2 text-ink-2">{note}</span>}
    </span>
  );
}

/** One tag per gene result that changes prescribing. */
export function GeneChips({ items, detail = false, className = "" }: { items: GeneFinding[]; detail?: boolean; className?: string }) {
  if (!items.length) return null;
  return (
    <span className={cx("inline-flex max-w-full flex-wrap items-center gap-1.5", className)}>
      {items.map((g) => {
        const block = g.severity === "block";
        return (
          <GeneTag key={g.gene} label={g.gene} tone={block ? "block" : "warn"} diplotype={detail}
            title={`${g.gene}. ${block ? "Avoid" : "Use with care"}: ${g.drugs.join(", ")}`}
            note={detail ? `${block ? "Avoid" : "Care with"} ${g.drugs.slice(0, 2).join(", ")}${g.drugs.length > 2 ? ` +${g.drugs.length - 2}` : ""}` : undefined} />
        );
      })}
    </span>
  );
}

/** The four things a prescriber must never miss, always in view on the patient record. */
export function SafetyStrip({ p }: { p: Patient }) {
  const alerts = useGeneAlerts();
  const genes = genesFor(alerts, p.id);
  const years = age(p.date_of_birth);
  const egfr = p.egfr;
  const kidneyTone: "info" | "critical" | "warn" | "ok" = egfr == null ? "info" : egfr < 30 ? "critical" : egfr < 60 ? "warn" : "ok";
  const recorded = (p.pgx ?? []).length;
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="mr-1 flex items-center gap-1 text-[11px] font-semibold uppercase tracking-[0.06em] text-faint">
        <Icon name="shield" size={14} /> Safety
      </span>
      <AllergyChip allergies={p.allergies} />
      <Pill tone={kidneyTone} icon="nephrology">eGFR {egfr ?? "unknown"}{egfr != null && " mL/min"}</Pill>
      {years >= 65 && <Pill tone="warn" icon="elderly">Age {years}</Pill>}
      {genes.length > 0 ? <GeneChips items={genes} detail />
        : recorded && !alerts ? <Pill tone="neutral" icon="genetics">{`${recorded} gene result${recorded === 1 ? "" : "s"} on file`}</Pill>
        : <Pill tone={recorded ? "ok" : "neutral"} icon="genetics">{recorded ? `${recorded} gene result${recorded === 1 ? "" : "s"}, none change prescribing` : "No gene results"}</Pill>}
    </div>
  );
}

const VITAL_CHIPS: { key: keyof Vitals; label: string; unit: string; bad: (v: number) => boolean }[] = [
  { key: "hr", label: "HR", unit: "", bad: (v) => v > 100 || v < 50 },
  { key: "sbp", label: "BP", unit: "", bad: (v) => v < 100 || v > 180 },
  { key: "rr", label: "RR", unit: "", bad: (v) => v > 20 || v < 10 },
  { key: "spo2", label: "SpO₂", unit: "%", bad: (v) => v < 94 },
  { key: "temp", label: "Temp", unit: "°", bad: (v) => v >= 38 || v < 36 },
  { key: "gcs", label: "GCS", unit: "", bad: (v) => v < 15 },
  { key: "pain", label: "Pain", unit: "/10", bad: (v) => v >= 7 },
];

/** Latest vitals as a compact row, abnormal values in red. */
export function VitalChips({ vitals }: { vitals: Vitals }) {
  const shown = VITAL_CHIPS.filter(({ key }) => vitals[key] != null);
  if (!shown.length) return <span className="text-[12px] text-muted">No vitals recorded for this visit.</span>;
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="mr-1 flex items-center gap-1 text-[11px] font-semibold uppercase tracking-[0.06em] text-faint">
        <Icon name="monitor_heart" size={14} /> Vitals
      </span>
      {shown.map(({ key, label, unit, bad }) => {
        const v = vitals[key] as number;
        const off = bad(v);
        return (
          <span key={key} className={cx("inline-flex h-6 items-baseline gap-1 rounded-full px-2.5 text-[12px] leading-6", off ? "bg-critical-bg text-critical" : "bg-well text-ink-2")}>
            <span className={cx("text-[11px]", off ? "opacity-80" : "text-muted")}>{label}</span>
            <span className="font-semibold tnum">{key === "sbp" ? `${v}/${vitals.dbp ?? "–"}` : v}{unit}</span>
            {off && <Icon name="arrow_outward" size={12} className="self-center" />}
          </span>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------- prescribe safely
type CheckState = "ok" | "warn" | "block" | "skip";
const CHECKS = [
  { prefix: "Gene check:", label: "Genes", icon: "genetics" },
  { prefix: "Renal check:", label: "Kidneys", icon: "nephrology" },
  { prefix: "Allergy check:", label: "Allergy", icon: "allergy" },
] as const;
const CHECK_STYLE: Record<CheckState, { cls: string; mark: string; word: string }> = {
  ok: { cls: "border-ok-line bg-ok-bg text-ok", mark: "check_circle", word: "Clear" },
  warn: { cls: "border-t2-line bg-t2-bg text-t2", mark: "error", word: "Caution" },
  block: { cls: "border-critical-line bg-critical-bg text-critical", mark: "block", word: "Blocked" },
  skip: { cls: "border-line bg-well text-muted", mark: "remove", word: "Skipped" },
};

const RANK: Record<CheckState, number> = { skip: 0, ok: 1, warn: 2, block: 3 };

/** Reads the three checks from the dose engine's steps. The patient's gene results are applied here too, so a gene
 *  that says "avoid" blocks the medicine even if the server answering is an older one without the gene check. */
function readChecks(d: DosePreview, gene?: GeneFinding) {
  return CHECKS.map((c) => {
    const step = d.steps.find((s) => s.startsWith(c.prefix));
    let state: CheckState = step ? (/blocked/i.test(step) ? "block" : /flagged|unknown/i.test(step) ? "warn" : "ok") : "skip";
    let note = step ? step.slice(c.prefix.length).trim() : "";
    if (c.prefix === "Gene check:" && gene) {
      const g: CheckState = gene.severity === "block" ? "block" : "warn";
      if (RANK[g] > RANK[state]) { state = g; note = `${cap(gene.gene)}: ${g === "block" ? "avoid this medicine" : "use with care or switch"}.`; }
    }
    if (!step && state === "skip") {
      if (d.contraindicated) note = "Skipped: an earlier check already blocked it.";
      else { state = "ok"; note = c.prefix === "Renal check:" ? "No kidney rule for this medicine." : c.prefix === "Gene check:" ? "No gene rule for this medicine." : "No matching allergy."; }
    }
    return { ...c, state, note: cap(note) };
  });
}

/** Pick a medicine, see every safety check at once, then draft it for sign-off. The draft button stays off while a
 *  check blocks the drug, so an unsafe order can't be drafted from here. */
export function PrescribeSafely({ p, enc }: { p: Patient; enc?: Encounter }) {
  const { manifest, reload } = useHeal();
  const tools = manifest?.manifest.tools ?? [];
  const canDraft = tools.includes("pharmacy.suggest_dose");
  const alerts = useGeneAlerts();
  const genes = genesFor(alerts, p.id);
  const { data: drugs } = useApi<Drug[]>("/api/formulary");
  const [drug, setDrug] = useState("");
  const { data: preview, error } = useApi<DosePreview>(drug ? `/api/formulary/${encodeURIComponent(drug)}/dose?patient_id=${p.id}` : null);
  const d = preview && preview.drug === drug ? preview : null;
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  useEffect(() => { setErr(null); setDone(null); }, [drug]);

  const avoid = new Set(genes.filter((g) => g.severity === "block").flatMap((g) => g.drugs));
  const caution = new Set(genes.filter((g) => g.severity !== "block").flatMap((g) => g.drugs));
  const mark = (name: string) => {
    const n = name.toLowerCase();
    if ([...avoid].some((x) => n.includes(x))) return " · avoid (gene)";
    if ([...caution].some((x) => n.includes(x))) return " · gene caution";
    if (p.allergies.some((a) => drugs?.find((x) => x.name === name)?.allergy_group?.toLowerCase() === a.toLowerCase())) return " · allergy";
    return "";
  };
  const geneHit = drug ? genes.find((g) => g.drugs.some((x) => drug.toLowerCase().includes(x))) : undefined;
  const checks = d ? readChecks(d, geneHit) : null;
  const blocked = !!d && (d.contraindicated || checks!.some((c) => c.state === "block"));
  const warnings = d ? [...d.warnings, ...(geneHit && !d.warnings.some((w) => w.includes(geneHit.gene.split(" ")[0]))
    ? [`${cap(geneHit.gene)}: ${geneHit.severity === "block" ? "avoid" : "use with care"} ${geneHit.drugs.slice(0, 3).join(", ")}.`] : [])] : [];
  const alternatives = blocked ? geneHit?.alternatives ?? [] : [];

  async function draft() {
    if (!enc || !d || blocked) return;
    setBusy(true); setErr(null); setDone(null);
    try {
      await post("/api/agents/pharmacy_agent/tools/pharmacy.suggest_dose", { args: { patient_id: p.id, drug_name: drug, encounter_id: enc.id } });
      await reload();
      setDone(drug);
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }

  return (
    <Card title="Prescribe safely" icon="medication" action={<TierBadge tier={canDraft ? "T2" : "T0"} short />}
      subtitle="Genes, kidneys and allergies checked before anything is drafted">
      <div className="space-y-4">
        <label className="flex h-11 items-center gap-2 rounded-[12px] bg-well px-3 focus-within:ring-2 focus-within:ring-primary/25">
          <Icon name="search" size={18} className="text-faint" />
          <select value={drug} onChange={(e) => setDrug(e.target.value)} aria-label="Medicine"
            className="min-w-0 flex-1 bg-transparent text-[14px] font-medium outline-none">
            <option value="">Choose a medicine from the formulary…</option>
            {drugs?.map((x) => <option key={x.id} value={x.name}>{x.name}{mark(x.name)}</option>)}
          </select>
        </label>

        {!drug && (
          <p className="text-[12.5px] text-muted">
            {genes.length ? <>This patient has {genes.length === 1 ? "a gene result that changes" : `${genes.length} gene results that change`} prescribing. Medicines to avoid are marked in the list.</>
              : "Each medicine is run through the same deterministic checks a pharmacist would do."}
          </p>
        )}
        {error && <ErrorNote error={error} />}
        {drug && !d && !error && <div className="grid gap-2 sm:grid-cols-3">{[0, 1, 2].map((i) => <div key={i} className="h-[74px] animate-shimmer rounded-[12px] bg-well" />)}</div>}

        {d && checks && (
          <>
            <ul className="stagger grid gap-2 sm:grid-cols-3">
              {checks.map((c) => {
                const s = CHECK_STYLE[c.state];
                return (
                  <li key={c.label} className={cx("rounded-[12px] border px-3 py-2.5", s.cls)}>
                    <span className="flex items-center gap-1.5 text-[12px] font-semibold">
                      <Icon name={c.icon} size={16} />{c.label}
                      <span className="ml-auto flex items-center gap-1"><Icon name={s.mark} size={15} fill />{s.word}</span>
                    </span>
                    <span className="mt-1 block text-[11.5px] leading-[15px] text-ink-2">{c.note}</span>
                  </li>
                );
              })}
            </ul>

            {blocked ? (
              <div className="rounded-[12px] border border-critical-line bg-critical-bg/60 px-3.5 py-3">
                <p className="flex items-start gap-2 font-semibold text-critical"><Icon name="block" size={18} className="mt-px" />Don’t give {drug} to this patient.</p>
                {warnings.length > 0 && <p className="mt-1 pl-[26px] text-[12.5px] text-ink-2">{warnings.join(" ")}</p>}
                {alternatives.length > 0 && (
                  <div className="mt-2.5 flex flex-wrap items-center gap-1.5 pl-[26px]">
                    <span className="text-[12px] text-muted">Safer options</span>
                    {alternatives.map((a) => {
                      const hit = drugs?.find((x) => a.toLowerCase().startsWith(x.name.toLowerCase()));
                      return hit
                        ? <button key={a} onClick={() => setDrug(hit.name)} className="fx-soft rounded-full border border-line bg-surface px-2.5 py-0.5 text-[12px] font-semibold hover:border-primary/40 hover:text-primary">{a}</button>
                        : <span key={a} className="rounded-full bg-surface px-2.5 py-0.5 text-[12px] text-ink-2">{a}</span>;
                    })}
                  </div>
                )}
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-x-5 gap-y-2 rounded-[12px] bg-well px-3.5 py-3">
                <div>
                  <span className="block text-[11px] font-medium text-muted">Suggested dose</span>
                  <span className="text-[20px] font-bold tracking-[-0.02em] tnum">{d.dose ?? "–"} {d.unit}</span>
                  <span className="ml-1.5 text-[12.5px] text-ink-2">{d.route}, {d.frequency}</span>
                </div>
                {warnings.length > 0 && (
                  <p className="flex min-w-0 flex-1 items-start gap-1.5 text-[12px] text-t2"><Icon name="error" size={15} className="mt-px" fill />{warnings.join(" ")}</p>
                )}
              </div>
            )}

            <details className="group rounded-[12px] bg-canvas px-3 py-2 text-[12px]">
              <summary className="flex cursor-pointer list-none items-center gap-1.5 font-semibold text-muted hover:text-ink">
                <Icon name="function" size={15} /> How this was worked out
                <Icon name="expand_more" size={16} className="ml-auto transition-transform group-open:rotate-180" />
              </summary>
              <ol className="mt-2 space-y-1 text-ink-2">
                {d.steps.map((s, i) => <li key={s} className="flex gap-2"><span className="w-4 shrink-0 text-faint tnum">{i + 1}</span>{s}</li>)}
              </ol>
            </details>

            <div className="flex flex-wrap items-center gap-2">
              {canDraft ? (
                <>
                  <Button variant="primary" icon="edit_note" disabled={busy || blocked || !enc} onClick={draft}
                    title={blocked ? "Blocked by a safety check" : !enc ? "The patient has no open visit" : undefined}>
                    {busy ? "Drafting…" : "Draft for sign-off"}
                  </Button>
                  <span className="text-[12px] text-muted">
                    {blocked ? "Blocked, so it can’t be drafted. Pick a safer option." : !enc ? "Open a visit first." : "The pharmacy agent drafts it. A doctor signs before anything happens."}
                  </span>
                </>
              ) : (
                <span className="flex items-center gap-1.5 text-[12px] text-muted"><Icon name="visibility" size={15} />Read only for your role. A prescriber drafts the order.</span>
              )}
            </div>
            {err && <ErrorNote error={err} />}
            {done && <p className="flex items-center gap-1.5 text-[12px] text-ok"><Icon name="check" size={15} />{done} drafted. It’s waiting for sign-off.</p>}
          </>
        )}
      </div>
    </Card>
  );
}

// ---------------------------------------------------------------- overviews
/** Patients whose genes change prescribing. Limited to the given patients when a list is passed (e.g. "my patients"). */
export function GeneAlertStrip({ patientIds, title = "Gene alerts in your care" }: { patientIds?: number[]; title?: string }) {
  const { go } = useHeal();
  const alerts = useGeneAlerts();
  if (!alerts) return null;
  const rows = alerts.alerts.filter((a) => !patientIds || patientIds.includes(a.patient_id));
  if (!rows.length) return null;
  const block = rows.some((r) => r.block);
  return (
    <section className={cx("mb-6 animate-rise overflow-hidden rounded-card border bg-surface shadow-card", block ? "border-critical-line" : "border-t2-line")}>
      <header className={cx("flex items-center gap-2.5 px-4 py-2.5", block ? "bg-critical-bg/60" : "bg-t2-bg/60")}>
        <IconTile icon="genetics" size={26} color={block ? "var(--c-red)" : "var(--c-orange)"} />
        <h2 className="text-title font-semibold">{title}</h2>
        <span className={cx("grid h-5 min-w-5 place-items-center rounded-full px-1.5 text-[11px] font-bold tnum text-white", block ? "bg-critical" : "bg-t2-edge")}>{rows.length}</span>
        <span className="ml-auto hidden text-[12px] text-muted sm:block">HEAL blocks or flags these medicines when they’re prescribed</span>
      </header>
      <ul className="divide-y divide-line">
        {rows.map((r) => (
          <li key={r.patient_id}>
            <button onClick={() => go("patient", r.patient_id)} className="group flex w-full flex-wrap items-center gap-x-4 gap-y-1.5 px-4 py-2.5 text-left hover:bg-well/60">
              <span className="min-w-[160px]">
                <span className="block font-semibold group-hover:text-primary">{r.name}</span>
                <span className="block text-[12px] text-muted tnum">{r.mrn}</span>
              </span>
              <GeneChips items={r.items} />
              <span className="min-w-0 flex-1 truncate text-[12.5px] text-ink-2">
                {r.items.map((i) => `${i.severity === "block" ? "Avoid" : "Care with"} ${i.drugs.slice(0, 3).join(", ")}`).join(" · ")}
              </span>
              <Icon name="chevron_right" size={18} className="text-faint group-hover:text-primary" />
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** What precision prescribing has done so far: the numbers that show impact. */
export function GeneImpact() {
  const alerts = useGeneAlerts();
  if (!alerts) return null;
  const i = alerts.impact;
  return (
    <section className="mb-6">
      <h2 className="mb-3 flex items-center gap-2 text-title font-semibold">
        <Icon name="genetics" size={20} className="text-primary" /> Precision prescribing impact
        <Info text="Counted live from gene results on record, pharmacy alerts sent and medication drafts that a gene, kidney or allergy check marked unsafe." />
      </h2>
      <div className="stagger grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Unsafe drafts flagged" value={i.unsafe_drafts_flagged} icon="block" tone={i.unsafe_drafts_flagged ? "critical" : "ok"}
          hint={`${i.unsafe_drafts_stopped} rejected by a doctor`} />
        <Stat label="Patients with risky genes" value={i.actionable} icon="genetics" tone={i.actionable ? "warn" : undefined} hint={`of ${i.genotyped} genotyped`} />
        <Stat label="Pharmacy gene alerts" value={i.pharmacy_alerts} icon="notifications_active" hint="Sent when a result changes prescribing" />
        <Stat weight="minor" label="Genotyped patients" value={i.genotyped} icon="biotech" hint="Results read from lab reports" />
      </div>
    </section>
  );
}

export const geneNote = (items: GeneFinding[], drug?: string) => {
  const n = (drug ?? "").toLowerCase();
  const hit = items.find((g) => g.drugs.some((x) => n.includes(x)));
  return hit ? `${cap(hit.gene)}: ${hit.severity === "block" ? "avoid" : "use with care"}` : null;
};
