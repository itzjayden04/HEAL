"use client";
// Precision prescribing building blocks: the safety strip, gene chips, the "Prescribe safely" check, the gene alert
// strip on overviews and the impact numbers. Every verdict comes from the backend's deterministic rules
// (app/pgx.py, app/dosing.py); nothing here decides anything clinical.
import { useEffect, useState } from "react";
import { api, post } from "@/lib/api";
import { age } from "@/lib/format";
import { useHeal } from "@/lib/store";
import { useApi } from "@/lib/useApi";
import type {
  AllergyStatus, Approval, CheckKey, CheckState, DosePreview, Drug, Encounter, GeneAlerts, GeneFinding,
  Patient, SafetyCheck, Vitals,
} from "@/lib/types";
import { Button, Card, cx, ErrorNote, Icon, IconTile, Info, Pill, Stat, TierBadge } from "./ui";

// ---------------------------------------------------------------- data
let cache: { key: string; at: number; p: Promise<GeneAlerts>; data?: GeneAlerts } | null = null;

/** Every gene and its result, plus the state of each medicine order. A corrected result changes the key, so the
 *  alerts are fetched again instead of sitting on the old answer (a changed result keeps the same count). */
function alertKey(patients: Patient[], approvals: Approval[]) {
  const genes = patients
    .map((p) => `${p.id}:${(p.pgx ?? []).map((g) => `${g.gene}=${g.result}`).sort().join(",")}`)
    .join("|");
  const orders = approvals.filter((a) => a.action === "medication_order").map((a) => `${a.id}${a.status[0]}`).join(",");
  return `${genes}#${orders}`;
}

export interface GeneAlertState { data: GeneAlerts | null; error: string | null; loading: boolean; reload: () => void }

/** Gene alerts for the whole hospital, shared by every screen. Refreshes when a gene result or a draft changes.
 *  `data` is null while loading, when the request fails, and whenever the answer we hold was fetched for older gene
 *  results. Null means "not checked", never "no problem": callers say so, they never show a pass. */
export function useGeneAlertState(): GeneAlertState {
  const { patients, approvals } = useHeal();
  const key = alertKey(patients, approvals);
  const [got, setGot] = useState<{ key: string; data: GeneAlerts } | null>(() => (cache?.data ? { key: cache.key, data: cache.data } : null));
  const [error, setError] = useState<string | null>(null);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    let live = true;
    let again: ReturnType<typeof setTimeout> | undefined;
    if (!cache || cache.key !== key || Date.now() - cache.at > 60_000) {
      const p = api<GeneAlerts>("/api/pgx/alerts");
      const entry: NonNullable<typeof cache> = { key, at: Date.now(), p };
      cache = entry;
      p.then((d) => { entry.data = d; }).catch(() => { if (cache === entry) cache = null; });
    }
    const entry = cache;
    entry.p
      .then((d) => { if (live) { setGot({ key: entry.key, data: d }); setError(null); } })
      .catch((e) => {
        if (!live) return;
        setError((e as Error).message || "Gene alerts could not be loaded.");
        again = setTimeout(() => setTries((n) => n + 1), 15_000);
      });
    return () => { live = false; clearTimeout(again); };
  }, [key, tries]);
  const fresh = got && got.key === key ? got.data : null;
  return { data: fresh, error, loading: !fresh && !error, reload: () => { cache = null; setTries((n) => n + 1); } };
}

export function useGeneAlerts(): GeneAlerts | null {
  return useGeneAlertState().data;
}

/** A gene alert opens the patient's Clinical tab, where Prescribe safely is. Set on the way out, read once on arrival. */
let wantClinical: number | null = null;
export const openOnClinical = (patientId: number) => { wantClinical = patientId; };
export const takeOpenOnClinical = (patientId: number) => {
  if (wantClinical !== patientId) return false;
  wantClinical = null;
  return true;
};

export function genesFor(alerts: GeneAlerts | null, patientId: number | null | undefined): GeneFinding[] {
  return alerts?.alerts.find((a) => a.patient_id === patientId)?.items ?? [];
}

// ---------------------------------------------------------------- chips
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** A short, stable stand-in for a set of facts, so a URL can say "this changed" without carrying patient detail. */
export function hash(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(36);
}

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
    <span title={title ?? label} className="inline-flex min-h-6 max-w-full items-stretch overflow-hidden whitespace-nowrap rounded-[6px] bg-well text-caption leading-6">
      <span aria-hidden className={cx("w-[3px] shrink-0", RULE[tone])} />
      <span className="pr-1.5 pl-2 font-semibold tracking-[-0.01em] text-ink">{g.gene}</span>
      <span className={cx("pr-2 font-medium", CALL[tone])}>{call ?? g.call}</span>
      {diplotype && g.diplotype && <span className="border-l border-line px-2 font-mono text-caption text-muted">{g.diplotype}</span>}
      {note && <span className="min-w-0 whitespace-normal border-l border-line px-2 text-ink-2">{note}</span>}
    </span>
  );
}

/** One tag per gene result that changes prescribing. Every medicine is listed: a drug to avoid is never cut off. */
export function GeneChips({ items, detail = false, className = "" }: { items: GeneFinding[]; detail?: boolean; className?: string }) {
  if (!items.length) return null;
  return (
    <span className={cx("inline-flex max-w-full flex-wrap items-center gap-1.5", className)}>
      {items.map((g) => {
        const block = g.severity === "block";
        return (
          <GeneTag key={g.gene} label={g.gene} tone={block ? "block" : "warn"} diplotype={detail}
            title={`${g.gene}. ${block ? "Avoid" : "Use with care"}: ${g.drugs.join(", ")}`}
            note={detail ? `${block ? "Avoid" : "Care with"} ${g.drugs.join(", ")}` : undefined} />
        );
      })}
    </span>
  );
}

// ---------------------------------------------------------------- allergies
/** Nobody asked, nobody recorded and "none, confirmed" are three different things. Only the confirmed one is green.
 *  Null is a fourth thing: the server sends no clinical detail to this work type, so the empty list is about what
 *  the reader may see, not about the patient. AllergyChip in ui.tsx draws the same four. */
export function allergyStatusOf(p: Patient): AllergyStatus | null {
  if (p.allergy_status) return p.allergy_status;
  if (p.allergy_status === null) return null; // withheld from this role, not "none"
  if (p.allergies.length) return "recorded";
  return "not_confirmed"; // an empty list on its own does not mean anyone asked
}

/** The patient's allergies in words, written the same way everywhere they are spelled out rather than drawn. */
export function allergyWords(p: Patient): string {
  const status = allergyStatusOf(p);
  return status === "recorded" ? p.allergies.join(", ")
    : status === "none_confirmed" ? "No known allergies, confirmed"
    : status === null ? "Not shown for your role"
    : "Allergies not confirmed";
}

/** The same four answers without the leading "Allergies", for the places that already carry the word as a label.
 *  Printing it on both sides of a rule read as two controls, and people clicked the half that does nothing. */
export function allergyValue(p: Patient): string {
  const status = allergyStatusOf(p);
  return status === "recorded" ? p.allergies.join(", ")
    : status === "none_confirmed" ? "none known, confirmed"
    : status === null ? "not shown for your role"
    : "not confirmed";
}

/** The patient's allergies, in full. Never shortened, never "NKDA" unless someone confirmed it. One phrase in one
 *  box: the label and the answer are a sentence, not two halves of a segmented control.
 *  Render this once per screen. Where a card below the header needs the same fact, it uses AllergyValue in words. */
export function AllergyTag({ p, className = "" }: { p: Patient; className?: string }) {
  const status = allergyStatusOf(p);
  // Only a confirmed "none" is green. "Nobody asked" and "your role is not shown this" are both grey, and neither
  // is ever written as a claim that the patient has no allergies.
  const recorded = status === "recorded";
  const confirmed = status === "none_confirmed";
  return (
    <span className={cx("inline-flex min-h-6 max-w-full items-stretch overflow-hidden rounded-[6px] text-caption leading-6",
      recorded ? "bg-critical-bg" : "bg-well", className)}>
      <span aria-hidden className={cx("w-[3px] shrink-0", recorded ? "bg-critical" : confirmed ? "bg-ok" : "bg-line-strong")} />
      <span className="min-w-0 whitespace-normal px-2">
        <span className="font-semibold text-ink">Allergies</span>
        <span className={cx("font-medium", recorded ? "text-critical" : confirmed ? "text-ok" : "text-ink-2")}>
          {" — "}{allergyValue(p)}
        </span>
      </span>
    </span>
  );
}

/** The allergy answer as a line of text, for a row of facts (the sign-off card). Recorded allergies stay loud:
 *  the tone is the same decision as the tag's, only drawn as words. */
export function AllergyValue({ p, label = "Allergies", className = "" }:
  { p: Patient; label?: string | null; className?: string }) {
  const status = allergyStatusOf(p);
  const recorded = status === "recorded";
  return (
    <span className={cx("min-w-0", className)}>
      {label && <span className="text-muted">{label} </span>}
      <span className={cx(recorded ? "font-semibold text-critical" : status === "none_confirmed" ? "text-ok" : "text-ink-2")}>
        {allergyValue(p)}
      </span>
    </span>
  );
}

/** Kidney function, written and weighted the same way wherever it decides a dose. An eGFR of 22 changes or blocks
 *  many medicines, so it is never quiet muted text on one screen and bold red on another. Under 60 still lowers
 *  some doses, so it is marked too. The number carries words as well as colour, for a screen reader. */
export function KidneyValue({ p, label = "Kidneys", className = "" }:
  { p: Patient; label?: string | null; className?: string }) {
  const e = p.egfr;
  const band = e == null ? null : e < 30 ? "severe" : e < 60 ? "reduced" : null;
  return (
    <span className={cx("min-w-0", className)}>
      {label && <span className="text-muted">{label} </span>}
      <span className={cx("tnum", band === "severe" ? "font-semibold text-critical" : band === "reduced" ? "font-semibold text-t2" : "text-ink-2")}>
        {e == null ? "not recorded" : `eGFR ${e} mL/min`}
        {band && <span className="sr-only">, {band === "severe" ? "severely reduced kidney function" : "reduced kidney function"}</span>}
      </span>
    </span>
  );
}

/** The four things a prescriber must never miss, always in view on the patient record. */
export function SafetyStrip({ p }: { p: Patient }) {
  const { data: alerts, error } = useGeneAlertState();
  const genes = genesFor(alerts, p.id);
  const years = age(p.date_of_birth);
  const egfr = p.egfr;
  const kidneyTone: "info" | "critical" | "warn" | "ok" = egfr == null ? "info" : egfr < 30 ? "critical" : egfr < 60 ? "warn" : "ok";
  const recorded = (p.pgx ?? []).length;
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="mr-1 flex items-center gap-1 text-caption font-semibold uppercase tracking-[0.06em] text-faint">
        <Icon name="shield" size={14} /> Safety
      </span>
      <AllergyTag p={p} />
      <Pill tone={kidneyTone} icon="nephrology">{egfr == null ? "Kidney function not recorded" : `eGFR ${egfr} mL/min`}</Pill>
      {years >= 65 && <Pill tone="warn" icon="elderly">Age {years}</Pill>}
      {genes.length > 0 ? <GeneChips items={genes} detail />
        : !alerts ? <Pill tone="neutral" icon="genetics">{error ? "Gene alerts could not be loaded" : "Genes not checked yet"}</Pill>
        : recorded ? (
          <>
            <Pill tone="ok" icon="genetics">{`${recorded} gene result${recorded === 1 ? "" : "s"} for this patient, none change prescribing`}</Pill>
            <Info label="About these gene results" text="This counts the results on record for this patient. It is not a pass for any one medicine: each medicine is checked against its own genes when it is prescribed, and a gene with no result shows as not checked yet." />
          </>
        )
        : <Pill tone="neutral" icon="genetics">Genes not checked yet</Pill>}
    </div>
  );
}

/** Which way a vital is wrong. GCS 13/15, SpO₂ 90%, a temperature of 35.2 and a heart rate of 44 are all abnormal
 *  because they are LOW; one up arrow for all of them says the opposite of what happened. */
export type VitalOff = "high" | "low" | null;
export const OFF_LOOK: Record<"high" | "low", { icon: string; said: string }> = {
  high: { icon: "arrow_upward", said: "above normal range" },
  low: { icon: "arrow_downward", said: "below normal range" },
};
/** Icon is aria-hidden everywhere, so a screen reader hears nothing of the colour or the arrow. These are the
 *  words it hears instead: without them "Heart rate 118" reads the same as "Heart rate 72". */
export function OffNote({ off }: { off: VitalOff }) {
  return off ? <span className="sr-only">, {OFF_LOOK[off].said}</span> : null;
}

const VITAL_CHIPS: { key: keyof Vitals; label: string; unit: string; off: (v: number) => VitalOff }[] = [
  { key: "hr", label: "HR", unit: "", off: (v) => (v > 100 ? "high" : v < 50 ? "low" : null) },
  { key: "sbp", label: "BP", unit: "", off: (v) => (v > 180 ? "high" : v < 100 ? "low" : null) },
  { key: "rr", label: "RR", unit: "", off: (v) => (v > 20 ? "high" : v < 10 ? "low" : null) },
  { key: "spo2", label: "SpO₂", unit: "%", off: (v) => (v < 94 ? "low" : null) },
  { key: "temp", label: "Temp", unit: "°", off: (v) => (v >= 38 ? "high" : v < 36 ? "low" : null) },
  { key: "gcs", label: "GCS", unit: "", off: (v) => (v < 15 ? "low" : null) },
  { key: "pain", label: "Pain", unit: "/10", off: (v) => (v >= 7 ? "high" : null) },
];

/** Latest vitals as a compact row, abnormal values in red. */
export function VitalChips({ vitals }: { vitals: Vitals }) {
  const shown = VITAL_CHIPS.filter(({ key }) => vitals[key] != null);
  if (!shown.length) return <span className="text-caption text-muted">No vitals recorded for this visit.</span>;
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="mr-1 flex items-center gap-1 text-caption font-semibold uppercase tracking-[0.06em] text-faint">
        <Icon name="monitor_heart" size={14} /> Vitals
      </span>
      {shown.map(({ key, label, unit, off }) => {
        const v = vitals[key] as number;
        const way = off(v);
        return (
          <span key={key} className={cx("inline-flex h-6 items-baseline gap-1 rounded-full px-2.5 text-caption leading-6", way ? "bg-critical-bg text-critical" : "bg-well text-ink-2")}>
            <span className={cx("text-caption", way ? "opacity-80" : "text-muted")}>{label}</span>
            <span className="font-semibold tnum">{key === "sbp" ? `${v}/${vitals.dbp ?? "–"}` : v}{unit}</span>
            <OffNote off={way} />
            {way && <Icon name={OFF_LOOK[way].icon} size={12} className="self-center" />}
          </span>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------- the one safety check row
/** Genes, kidneys and allergy, drawn the same way everywhere: Prescribe safely, the pharmacy queue, the order card
 *  and the patient header. One component, so the same medicine reads the same on every screen. */
export const CHECK_ORDER: CheckKey[] = ["genes", "kidneys", "allergy"];
const CHECK_META: Record<CheckKey, { label: string; icon: string }> = {
  genes: { label: "Genes", icon: "genetics" },
  kidneys: { label: "Kidneys", icon: "nephrology" },
  allergy: { label: "Allergy", icon: "allergy" },
};
/** The owner's words. Grey is "we don't know", and it is never a pass. */
const STATE_STYLE: Record<CheckState, { word: string; mark: string; card: string; rule: string; text: string; next: string }> = {
  clear: { word: "Clear", mark: "check_circle", card: "border-ok-line bg-ok-bg", rule: "bg-ok", text: "text-ok", next: "" },
  caution: { word: "Caution", mark: "error", card: "border-t2-line bg-t2-bg", rule: "bg-t2-edge", text: "text-t2", next: "Read this before you sign." },
  blocked: { word: "Blocked", mark: "block", card: "border-critical-line bg-critical-bg", rule: "bg-critical", text: "text-critical", next: "Do not give it. Choose a safer medicine." },
  lowered: { word: "Dose lowered", mark: "trending_down", card: "border-t2-line bg-t2-bg", rule: "bg-t2-edge", text: "text-t2", next: "Check the lowered dose before you sign." },
  not_checked: { word: "Not checked yet", mark: "help", card: "border-line-strong bg-well", rule: "bg-line-strong", text: "text-ink-2", next: "Order the test, or check it yourself before you sign." },
  no_rule: { word: "No rule for this medicine", mark: "remove", card: "border-line bg-well", rule: "bg-line-strong", text: "text-muted", next: "" },
  skipped: { word: "Skipped", mark: "remove", card: "border-line bg-well", rule: "bg-line-strong", text: "text-muted", next: "An earlier check already blocked it." },
};
/** How much a state must be shown: a check is only ever raised, never quietened. */
const RANK: Record<CheckState, number> = { no_rule: 0, skipped: 0, clear: 1, not_checked: 2, lowered: 3, caution: 4, blocked: 5 };

/** The owner's phrase for this state, for one-line places like the pharmacy queue. */
const PHRASE: Partial<Record<CheckKey, Partial<Record<CheckState, string>>>> = {
  genes: {
    clear: "No gene problem", caution: "Gene caution", blocked: "The gene result blocks it",
    not_checked: "Genes not checked yet", no_rule: "No gene rule for this medicine", skipped: "Genes not checked: blocked earlier",
  },
  kidneys: { clear: "Kidney dose checked", lowered: "Dose lowered for the kidneys", not_checked: "Kidney function not recorded", no_rule: "No kidney rule for this medicine" },
  allergy: { clear: "No matching allergy", blocked: "The allergy blocks it", not_checked: "Allergies not confirmed", no_rule: "No allergy rule for this medicine" },
};
export const checkPhrase = (c: SafetyCheck) => PHRASE[c.key]?.[c.state] ?? `${CHECK_META[c.key].label}: ${STATE_STYLE[c.state].word}`;
export const checkTone = (c: SafetyCheck) => STATE_STYLE[c.state].text;
export const worstCheck = (checks: SafetyCheck[]) => checks.reduce<SafetyCheck | null>((w, c) => (!w || RANK[c.state] > RANK[w.state] ? c : w), null);

/** One check: the state, one plain sentence, and what to do next. */
export function CheckRow({ c, compact = false, hideNext = false, className = "" }:
  { c: SafetyCheck; compact?: boolean; hideNext?: boolean; className?: string }) {
  const m = CHECK_META[c.key];
  const s = STATE_STYLE[c.state];
  const lead = NEEDS_LOOK.includes(c.state) ? checkPhrase(c) : m.label;
  const bare = (t: string) => t.replace(/[.\s]+$/, "").toLowerCase();
  const note = c.note && bare(c.note) === bare(lead) ? "" : c.note;
  if (compact) {
    return (
      <span className={cx("flex min-w-0 items-start gap-2 text-caption", className)}>
        <span aria-hidden className={cx("mt-[5px] h-3 w-[3px] shrink-0 rounded-full", s.rule)} />
        <span className="min-w-0">
          {/* A check that needs a person leads with its verdict. A quiet one leads with its name, because its own
              sentence already says what was found, and a verdict repeated as its own explanation reads as padding. */}
          <span className={cx("font-semibold", s.text)}>{lead}</span>
          {note && <span className="text-ink-2"> {note}</span>}
          {s.next && !hideNext && <span className="block text-caption text-muted">{s.next}</span>}
        </span>
      </span>
    );
  }
  return (
    <li className={cx("rounded-[12px] border px-3 py-2.5", s.card, className)}>
      <span className={cx("flex items-center gap-1.5 text-caption font-semibold", s.text)}>
        <Icon name={m.icon} size={16} />{m.label}
        <span className="ml-auto flex items-center gap-1 text-right"><Icon name={s.mark} size={15} fill />{s.word}</span>
      </span>
      {c.note && <span className="mt-1 block text-caption text-ink-2">{c.note}</span>}
      {s.next && <span className="mt-1 block text-caption text-muted">{s.next}</span>}
    </li>
  );
}

/** The three checks, led by whatever needs a person. All three are always there and always in the same order,
 *  whether they are on the face of the card or behind the one-line summary. */
/** The states that need a person to look. Everything else stays quiet on purpose: a screen that shouts the same
 *  way on a safe order as on a dangerous one teaches people to stop reading it, and then the one that matters is
 *  missed too. Nothing is hidden — the full three are a click away, and anything unresolved stays on the face. */
const NEEDS_LOOK: CheckState[] = ["blocked", "caution", "lowered", "not_checked"];

export function CheckGrid({ checks, hideAdvice = false, className = "" }:
  { checks: SafetyCheck[]; hideAdvice?: boolean; className?: string }) {
  const [open, setOpen] = useState(false);
  const look = checks.filter((c) => NEEDS_LOOK.includes(c.state));
  const fine = checks.filter((c) => c.state === "clear" || c.state === "no_rule");
  const skipped = checks.filter((c) => c.state === "skipped");
  // The same sentence printed under three checks is read as wallpaper, so each piece of advice is said once.
  const advice = hideAdvice ? [] : [...new Set(look.map((c) => STATE_STYLE[c.state].next).filter(Boolean))];
  const names = (l: SafetyCheck[], lower = true) =>
    l.map((c) => (lower ? CHECK_META[c.key].label.toLowerCase() : CHECK_META[c.key].label)).join(", ");

  if (!look.length) {
    return (
      <div className={cx("rounded-[12px] border border-ok-line bg-ok-bg", className)}>
        <button type="button" onClick={() => setOpen(!open)} aria-expanded={open}
          className="flex w-full items-center gap-2 rounded-[12px] px-3 py-2 text-left text-body font-semibold text-ok">
          <Icon name="check_circle" size={16} fill />
          <span className="min-w-0">Genes, kidneys and allergies checked. Nothing to flag.</span>
          <Icon name={open ? "expand_less" : "expand_more"} size={16} className="ml-auto shrink-0" />
        </button>
        {open && (
          <ul className="grid gap-1.5 border-t border-ok-line px-3 py-2">
            {checks.map((c) => <li key={c.key}><CheckRow c={c} compact /></li>)}
          </ul>
        )}
      </div>
    );
  }
  const worst = NEEDS_LOOK.find((s) => look.some((c) => c.state === s))!;
  return (
    <div className={cx("grid gap-2 rounded-[12px] border px-3 py-2.5", STATE_STYLE[worst].card, className)}>
      <ul className="stagger grid gap-2">{look.map((c) => <li key={c.key}><CheckRow c={c} compact hideNext /></li>)}</ul>
      {advice.map((a) => <p key={a} className="text-caption text-ink-2">{a}</p>)}
      {fine.length > 0 && <p className="text-caption text-muted">Also checked: {names(fine)} — nothing to flag.</p>}
      {skipped.length > 0 && (
        <p className="text-caption text-muted">
          {names(skipped, false)}: not run, because an earlier check already blocked this medicine.
        </p>
      )}
    </div>
  );
}

/** Three checks we could not read: never a pass. Used while a result is loading or an older server answers. */
export const unknownChecks = (note = "HEAL has not checked this yet."): SafetyCheck[] =>
  CHECK_ORDER.map((key) => ({ key, state: "not_checked" as CheckState, note }));

// ---------------------------------------------------------------- prescribe safely
const STEP_PREFIX: Record<CheckKey, string> = { genes: "Gene check:", kidneys: "Renal check:", allergy: "Allergy check:" };

/** Only for a server that does not send `checks` yet. Every sentence the dose engine writes is matched exactly;
 *  anything else is "not checked yet", so a sentence we cannot read never becomes a green tick. */
function checkFromStep(key: CheckKey, d: DosePreview, p?: Patient): SafetyCheck {
  const step = d.steps.find((s) => s.startsWith(STEP_PREFIX[key]));
  if (!step) {
    if (d.contraindicated) return { key, state: "skipped", note: "An earlier check already blocked this medicine." };
    // The dose engine always writes a gene line and an allergy line, so if either is absent these steps are not a
    // full run and nothing here may be read as "fine". Only the kidney line is left out on purpose, when the
    // medicine has no kidney rule, and only a full run proves that is why it is missing.
    const full = d.steps.some((s) => s.startsWith(STEP_PREFIX.genes)) && d.steps.some((s) => s.startsWith(STEP_PREFIX.allergy));
    return full && key === "kidneys"
      ? { key, state: "no_rule", note: `${d.drug} has no kidney rule, so no dose change is needed.` }
      : { key, state: "not_checked", note: `No ${{ genes: "gene", kidneys: "kidney", allergy: "allergy" }[key]} check is on record for this order.` };
  }
  const note = cap(step.slice(STEP_PREFIX[key].length).trim());
  const state: CheckState =
    /so the drug is blocked/i.test(step) ? "blocked"
    : /no .+ result on record/i.test(step) ? "not_checked"
    : /flagged for the prescriber/i.test(step) ? "caution"
    : /egfr unknown/i.test(step) ? "not_checked"
    : /no gene rule for this medicine/i.test(step) ? "no_rule"
    : /no adjustment needed/i.test(step) ? "clear"
    : /^renal check: egfr .+ <.+ x /i.test(step) ? "lowered"
    : /no matching allergy/i.test(step) ? (p && (allergyStatusOf(p) ?? "not_confirmed") === "not_confirmed" ? "not_checked" : "clear")
    : "not_checked";
  if (state === "not_checked" && /no matching allergy/i.test(step)) {
    return { key, state, note: "Nobody has confirmed this patient's allergies." };
  }
  return { key, state, note };
}

/** The three checks for a dose preview. The server's own `checks` win; otherwise they are read from its steps, and
 *  anything unreadable is "not checked yet". The patient's gene results can only ever raise a check, never lower it. */
export function doseChecks(d: DosePreview, gene?: GeneFinding, p?: Patient): SafetyCheck[] {
  const given = d.checks?.length ? d.checks : null;
  return CHECK_ORDER.map((key) => {
    let c = given?.find((x) => x.key === key) ?? checkFromStep(key, d, p);
    if (key === "genes" && gene) {
      const raised: CheckState = gene.severity === "block" ? "blocked" : "caution";
      if (RANK[raised] > RANK[c.state]) {
        c = { key, state: raised, note: `${cap(gene.gene)}: ${raised === "blocked" ? "avoid this medicine" : "use with care or switch"}. Avoid ${gene.drugs.join(", ")}.` };
      }
    }
    return c;
  });
}

/** The three checks for an order that is already drafted or signed. `safety` is the live re-check; without it we fall
 *  back to the steps stored on the order, and to "not checked yet" for anything we cannot read. */
export function orderChecks(a: Approval, gene?: GeneFinding, p?: Patient): SafetyCheck[] {
  if (a.safety?.checks?.length) {
    const live = a.safety.checks;
    return CHECK_ORDER.map((key) => live.find((x) => x.key === key) ?? { key, state: "not_checked" as CheckState, note: "HEAL did not re-check this." });
  }
  const pl = a.payload ?? {};
  const asPreview: DosePreview = {
    drug: String(pl.drug ?? ""), dose: pl.dose ?? null, unit: String(pl.unit ?? ""), route: String(pl.route ?? ""),
    frequency: String(pl.frequency ?? ""), contraindicated: Boolean(pl.contraindicated),
    warnings: Array.isArray(pl.warnings) ? pl.warnings : [], steps: Array.isArray(pl.steps) ? pl.steps : [],
  };
  if (!asPreview.steps.length) return unknownChecks("HEAL has not re-checked this order.");
  return doseChecks(asPreview, gene, p);
}

/** Pick a medicine, see every safety check at once, then draft it for sign-off. The draft button stays off while a
 *  check blocks the drug, so an unsafe order can't be drafted from here. */
export function PrescribeSafely({ p, enc }: { p: Patient; enc?: Encounter }) {
  const { manifest, reload, go } = useHeal();
  const tools = manifest?.manifest.tools ?? [];
  const canDraft = tools.includes("pharmacy.suggest_dose");
  const canSign = (manifest?.manifest.can_approve ?? []).includes("medication_order");
  const alerts = useGeneAlerts();
  const genes = genesFor(alerts, p.id);
  const [drug, setDrug] = useState("");
  // The marks on the list and the preview are both redone when the patient's allergies, kidneys or genes change,
  // not only when the medicine does.
  const facts = `${p.allergies.join(",")}|${p.egfr ?? ""}|${(p.pgx ?? []).map((g) => `${g.gene}=${g.result}`).join(",")}`;
  // Asked for this patient, so every medicine comes back with that patient's own gene, kidney and allergy check
  // on it. The rules stay on the server; this screen only shows what it is told.
  const { data: drugs } = useApi<Drug[]>(`/api/formulary?patient_id=${p.id}&v=${encodeURIComponent(hash(facts))}`);
  const { data: preview, error } = useApi<DosePreview>(drug ? `/api/formulary/${encodeURIComponent(drug)}/dose?patient_id=${p.id}&v=${encodeURIComponent(hash(facts))}` : null);
  const d = preview && preview.drug === drug ? preview : null;
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [blockedDraft, setBlockedDraft] = useState<string | null>(null);
  useEffect(() => { setErr(null); setDone(null); setBlockedDraft(null); }, [drug]);

  // The mark beside a medicine is the server's own verdict for this patient: genes, kidneys and allergy, with
  // `state` already the loudest of the three. Nothing is worked out here, so the list cannot drift from the rule
  // that refuses the order. No for_patient means the server did not check, and then nothing is claimed either way.
  const mark = (x: Drug) => (x.for_patient ? ` · ${STATE_STYLE[x.for_patient.state].word}` : "");
  // Blocked and caution get their reason written out below the list, where it is read in full and never cut off.
  // The medicine already picked is left out of both: its own checks and its own panel sit a few lines below, and
  // the same sentence three times on one screen is how a reader learns to stop reading any of them.
  const flagged = (drugs ?? []).filter((x) => x.name !== drug
    && (x.for_patient?.state === "blocked" || x.for_patient?.state === "caution"));
  const unchecked = (drugs ?? []).filter((x) => x.name !== drug && x.for_patient?.state === "not_checked");
  const marked = (drugs ?? []).some((x) => x.for_patient);
  const geneHit = drug ? geneFindingFor(genes, drug) : undefined;
  const checks = d ? doseChecks(d, geneHit, p) : null;
  const blocked = !!d && (d.contraindicated || checks!.some((c) => c.state === "blocked"));
  // Every warning the engine sent, plus the gene finding when the checks above do not already carry it. Nothing
  // is dropped: the check list sits directly above this and shows every check that needs a person, with its own
  // sentence, so repeating those here only taught the reader to skim past the line that matters.
  const warnings = d ? [
    ...d.warnings,
    ...(geneHit && !d.warnings.some((w) => w.includes(geneHit.gene.split(" ")[0]))
      && !(checks ?? []).some((c) => c.key === "genes" && NEEDS_LOOK.includes(c.state))
      ? [`${cap(geneHit.gene)}: ${geneHit.severity === "block" ? "avoid" : "use with care"} ${geneHit.drugs.join(", ")}.`] : []),
  ] : [];
  const alternatives = blocked ? geneHit?.alternatives ?? [] : [];

  async function draft() {
    if (!enc || !d || blocked) return;
    setBusy(true); setErr(null); setDone(null); setBlockedDraft(null);
    try {
      const r = await post<{ result?: { contraindicated?: boolean; warnings?: string[] } }>(
        "/api/agents/pharmacy_agent/tools/pharmacy.suggest_dose",
        { args: { patient_id: p.id, drug_name: drug, encounter_id: enc.id } });
      await reload();
      // Read the reply. If the server blocked it after all, say so instead of "waiting for sign-off".
      if (r?.result?.contraindicated) setBlockedDraft(r.result.warnings?.join(" ") || "");
      else setDone(drug);
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }

  return (
    <Card title="Prescribe safely" icon="medication" action={<TierBadge tier={canDraft ? "T2" : "T0"} short />}
      subtitle="Genes, kidneys and allergies checked before anything is drafted">
      <div className="space-y-4">
        <label className="flex h-11 items-center gap-2 rounded-[12px] bg-well px-3 focus-within:ring-2 focus-within:ring-primary/25">
          <Icon name="search" size={18} className="text-faint" />
          <select value={drug} onChange={(e) => setDrug(e.target.value)} aria-label="Medicine"
            className="min-w-0 flex-1 bg-transparent text-body font-medium outline-none">
            <option value="">Choose a medicine from the formulary…</option>
            {drugs?.map((x) => <option key={x.id} value={x.name}>{x.name}{mark(x)}</option>)}
          </select>
        </label>

        {/* The allergy tag is not repeated here: the safety strip at the top of this screen carries it, and the
            allergy check for the medicine picked below is one of the three checks, with its own verdict. */}
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-body text-ink-2">
          {drugs && <span className="min-w-0">{marked
            ? "Every medicine in the list carries this patient's own gene, kidney and allergy check."
            : "Medicines are not marked for this patient here. Pick one to see its checks."}</span>}
        </p>

        {flagged.length > 0 && (
          <ul className="space-y-1.5 rounded-[12px] bg-well px-3 py-2.5">
            <li className="text-caption font-semibold uppercase tracking-[0.06em] text-faint">What this patient's record changes</li>
            {flagged.map((x) => {
              const s = STATE_STYLE[x.for_patient!.state];
              return (
                <li key={x.id} className="flex min-w-0 items-start gap-2 text-caption">
                  <span aria-hidden className={cx("mt-[5px] h-3 w-[3px] shrink-0 rounded-full", s.rule)} />
                  <span className="min-w-0">
                    <button type="button" onClick={() => setDrug(x.name)} className="font-semibold text-ink hover:text-primary hover:underline">{x.name}</button>
                    <span className={cx("ml-1.5 font-semibold", s.text)}>{s.word}</span>
                    <span className="block text-ink-2">{x.for_patient!.note}</span>
                  </span>
                </li>
              );
            })}
          </ul>
        )}
        {unchecked.length > 0 && (
          <p className="flex min-w-0 items-start gap-2 text-caption text-ink-2">
            <span aria-hidden className="mt-[5px] h-3 w-[3px] shrink-0 rounded-full bg-line-strong" />
            <span>{unchecked.length === 1 ? "One medicine in the list" : `${unchecked.length} medicines in the list`} could not be checked all the way for this patient, so {unchecked.length === 1 ? "it is" : "they are"} marked Not checked yet. That is not the same as fine.</span>
          </p>
        )}

        {!drug && (
          <p className="text-body text-muted">
            {genes.length ? <>This patient has {genes.length === 1 ? "a gene result that changes" : `${genes.length} gene results that change`} prescribing. {marked ? "Medicines to avoid are marked in the list." : "Pick a medicine to see what the result means for it."}</>
              : "Every medicine is checked against this patient's genes, kidneys and allergies, the same way each time."}
          </p>
        )}
        {error && <ErrorNote error={error} />}
        {drug && !d && !error && <div className="grid gap-2 sm:grid-cols-3">{[0, 1, 2].map((i) => <div key={i} className="h-[74px] animate-shimmer rounded-[12px] bg-well" />)}</div>}

        {d && checks && (
          <>
            <CheckGrid checks={checks} />

            {blocked ? (
              <div className="rounded-[12px] border border-critical-line bg-critical-bg/60 px-3.5 py-3">
                <p className="flex items-start gap-2 font-semibold text-critical"><Icon name="block" size={18} className="mt-px" />Don’t give {drug} to this patient.</p>
                {warnings.length > 0 && <p className="mt-1 pl-[26px] text-body text-ink-2">{warnings.join(" ")}</p>}
                {alternatives.length > 0 && (
                  <div className="mt-2.5 flex flex-wrap items-center gap-1.5 pl-[26px]">
                    <span className="text-caption font-semibold text-ink-2">Choose a safer medicine</span>
                    {alternatives.map((a) => {
                      const hit = drugs?.find((x) => a.toLowerCase().startsWith(x.name.toLowerCase()));
                      return hit
                        ? <button key={a} onClick={() => setDrug(hit.name)} className="fx-soft rounded-[6px] border border-line bg-surface px-2.5 py-0.5 text-caption font-semibold hover:border-primary/40 hover:text-primary">{a}</button>
                        : <span key={a} className="rounded-[6px] bg-surface px-2.5 py-0.5 text-caption text-ink-2" title="Not in the formulary">{a} · not in the formulary, ask pharmacy</span>;
                    })}
                  </div>
                )}
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-x-5 gap-y-2 rounded-[12px] bg-well px-3.5 py-3">
                <div>
                  <span className="block text-caption font-medium text-muted">Suggested dose</span>
                  <span className="text-heading font-bold tracking-[-0.02em] tnum">{d.dose ?? "–"} {d.unit}</span>
                  <span className="ml-1.5 text-body text-ink-2">{d.route}, {d.frequency}</span>
                </div>
                {warnings.length > 0 && (
                  <p className="flex min-w-0 flex-1 items-start gap-1.5 text-caption text-t2"><Icon name="error" size={15} className="mt-px" fill />{warnings.join(" ")}</p>
                )}
              </div>
            )}

            <details className="group rounded-[12px] bg-canvas px-3 py-2 text-caption">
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
                  <span className="text-caption text-muted">
                    {blocked ? "Blocked, so it can’t be drafted. Pick a safer option." : !enc ? "Open a visit first." : "The pharmacy agent drafts it. A doctor signs before anything happens."}
                  </span>
                </>
              ) : (
                <span className="flex items-center gap-1.5 text-caption text-muted"><Icon name="visibility" size={15} />Read only for your role. A prescriber drafts the order.</span>
              )}
            </div>
            {err && <ErrorNote error={err} />}
            {blockedDraft !== null && (
              <p className="flex items-start gap-1.5 rounded-[12px] border border-critical-line bg-critical-bg px-3 py-2 text-body font-semibold text-critical">
                <Icon name="block" size={16} className="mt-px" fill />
                <span>Unsafe medicine blocked. Nothing was drafted.{blockedDraft ? ` ${blockedDraft}` : ""}</span>
              </p>
            )}
            {done && (
              <div className="flex flex-wrap items-center gap-2">
                <p className="flex items-center gap-1.5 text-caption text-ok"><Icon name="check" size={15} />{done} drafted. It needs a doctor’s signature.</p>
                {canSign && <Button icon="task_alt" onClick={() => go("approvals")}>Review and sign</Button>}
              </div>
            )}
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
  const { data: alerts, error, loading, reload } = useGeneAlertState();
  // "Could not load" must never look like "no alerts".
  if (error) {
    return (
      <section className="mb-6 flex flex-wrap items-center gap-3 rounded-card border border-t2-line bg-t2-bg/60 px-4 py-2.5">
        <Icon name="genetics" size={18} className="text-t2" />
        <p className="min-w-0 text-body text-ink-2">Gene alerts could not be loaded. Check each patient’s genes before you prescribe.</p>
        <button onClick={reload} className="ml-auto text-caption font-semibold text-primary hover:underline">Try again</button>
      </section>
    );
  }
  if (loading) return <div className="mb-6 h-[52px] animate-shimmer rounded-card bg-well" />;
  if (!alerts) return null;
  const rows = alerts.alerts.filter((a) => !patientIds || patientIds.includes(a.patient_id));
  if (!rows.length) return null;
  const block = rows.some((r) => r.block);
  return (
    <section className={cx("mb-6 animate-rise overflow-hidden rounded-card border bg-surface shadow-card", block ? "border-critical-line" : "border-t2-line")}>
      <header className={cx("flex items-center gap-2.5 px-4 py-2.5", block ? "bg-critical-bg/60" : "bg-t2-bg/60")}>
        <IconTile icon="genetics" size={26} color={block ? "var(--c-red)" : "var(--c-orange)"} />
        <h2 className="text-title font-semibold">{title}</h2>
        <span className={cx("grid h-5 min-w-5 place-items-center rounded-full px-1.5 text-caption font-bold tnum text-white", block ? "bg-critical" : "bg-t2-edge")}>{rows.length}</span>
        <span className="ml-auto hidden text-caption text-muted sm:block">HEAL blocks or flags these medicines when they’re prescribed</span>
      </header>
      <ul className="divide-y divide-line">
        {rows.map((r) => (
          <li key={r.patient_id}>
            <button onClick={() => { openOnClinical(r.patient_id); go("patient", r.patient_id); }}
              title="Opens this patient's Clinical tab, where Prescribe safely is"
              className="group flex w-full flex-wrap items-center gap-x-4 gap-y-1.5 px-4 py-2.5 text-left hover:bg-well/60">
              <span className="min-w-[160px]">
                <span className="block font-semibold group-hover:text-primary">{r.name}</span>
                <span className="block text-caption text-muted tnum">{r.mrn}</span>
              </span>
              <GeneChips items={r.items} />
              {/* On a phone the medicines to avoid take their own line: a warning is never clipped to fit. */}
              <span className="min-w-0 flex-1 basis-full text-body text-ink-2 sm:basis-0">
                {r.items.map((i) => `${i.severity === "block" ? "Avoid" : "Care with"} ${i.drugs.join(", ")}`).join(" · ")}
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

/** The gene finding for one medicine, if there is one. Use `orderChecks` or `doseChecks` for the state:
 *  "no finding" is not the same as "checked and fine", and only the checks know the difference. */
export const geneFindingFor = (items: GeneFinding[], drug?: string) => {
  const n = (drug ?? "").toLowerCase();
  return items.find((g) => g.drugs.some((x) => n.includes(x)));
};
