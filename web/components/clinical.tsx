"use client";
// Clinical building blocks shared by several screens.
import { VITAL } from "@/lib/vitals";
import { Mascot } from "./buddy";
import { useEffect, useRef, useState } from "react";
import { post } from "@/lib/api";
import { doseNotGiven, doseWasGiven } from "@/lib/dose";
import { age, ago, clock, duration, minutesSince, titleCase } from "@/lib/format";
import { ROLE_LABEL } from "@/lib/roles";
import { useHeal } from "@/lib/store";
import type { Approval, Patient, Vitals } from "@/lib/types";
import { Bump } from "./motion";
import { BedPicker } from "./stay";
import {
  AllergyTag, AllergyValue, CheckGrid, geneFindingFor, GeneChips, genesFor, KidneyValue, notInChecks, OFF_LOOK, OffNote,
  openOnClinical, orderChecks, useGeneAlertState, type VitalOff,
} from "./genes";
import { Avatar, Button, cx, inputCls, ErrorNote, Icon, Info, Pill, TRIAGE_NAME, TriagePill } from "./ui";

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
        <span className="block truncate text-caption text-muted tnum">{sub ?? p.mrn}</span>
      </span>
    </button>
  );
}

export function VitalsGrid({ vitals, cols = 4 }: { vitals: Vitals; cols?: 3 | 4 }) {
  return (
    <div className={cx("grid gap-2", cols === 4 ? "grid-cols-[repeat(auto-fill,minmax(142px,1fr))]" : "grid-cols-2 sm:grid-cols-3")}>
      {VITAL.map(({ key, label, unit, off }) => {
        const v = vitals[key];
        const way = v == null ? null : off(v);
        const value = key === "sbp" && v != null ? `${v}/${vitals.dbp ?? "–"}` : v ?? "–";
        return (
          <div key={key} className={cx("rounded-lg px-3 py-2.5", way ? "bg-critical-bg" : "bg-well")}>
            <div className="flex items-center justify-between whitespace-nowrap text-caption text-muted">
              <span>{label}<OffNote off={way} /></span>
              {way && <Icon name={OFF_LOOK[way].icon} size={13} className="text-critical" />}
            </div>
            <div className="mt-0.5 flex items-baseline gap-1 whitespace-nowrap">
              <span className={cx("text-heading font-bold tracking-[-0.02em] tnum", way ? "text-critical" : "text-ink")}>{value}</span>
              <span className="text-caption text-muted">{unit}</span>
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
        ? { title: `${p.drug}: do not give`, icon: "block", kind: "Medication" }
        : { title: `${p.drug} ${p.dose} ${p.unit} ${p.route}, ${p.frequency}`, icon: "medication", kind: "Medication" };
    case "imaging_order":
      return { title: p.study, icon: "radiology", kind: "Imaging" };
    case "triage_level":
      return { title: `Triage level ${p.level}, ${TRIAGE_NAME[p.level]?.toLowerCase()}`, icon: "monitor_heart", kind: "Triage" };
    case "bed_assignment":
      return { title: p.bed ? `Bed ${p.bed}, ${p.ward}` : "Bed", icon: "bed", kind: "Bed" };
    case "report_draft":
      return { title: `Report: ${p.study ?? "imaging"}`, icon: "lab_profile", kind: "Report" };
    default:
      return { title: typeof p.title === "string" && p.title ? p.title : titleCase(a.action), icon: "clinical_notes", kind: "Suggestion" };
  }
}

/** The document that a signature files, in full. A person has to be able to read what they are signing. */
function documentOf(a: Approval): [string | null, string][] {
  const p = a.payload;
  if (a.action === "report_draft") return ([["Findings", p.findings], ["Impression", p.impression]] as [string, unknown][]).filter((x): x is [string, string] => typeof x[1] === "string" && !!x[1]);
  return typeof p.text === "string" && p.text.trim() ? [[null, p.text.trim()]] : [];
}

/** Where a medicine order has got to, in the order it really happens. A dose waiting on pharmacy says so in words. */
export function OrderTrack({ a }: { a: Approval }) {
  const { tasks } = useHeal();
  const pl = a.payload ?? {};
  const give = tasks.find((t) => t.payload?.approval_id === a.id);
  const stopped = a.status === "rejected" || a.status === "cancelled";
  const signed = a.status === "approved";
  const verified = Boolean(pl.verified_by);
  // The same test the server uses (api/app/routers/clinical.py `_was_given`). A closed task is not a dose: an
  // outcome of "Not given" closes one, and so does a cancelled order.
  const given = doseWasGiven(give);
  const notGiven = !!give && !given && doseNotGiven(give);
  const by = give?.payload?.fulfilled_by ? ` by ${give.payload.fulfilled_by}` : "";
  // Given on the urgent exception, before a pharmacist had checked the order.
  const early = pl.given_unverified as { by?: string; at?: string; reason?: string } | undefined;
  const steps: { label: string; done: boolean }[] = [
    { label: "Drafted", done: true },
    { label: "Signed", done: signed },
    { label: "Verified by pharmacy", done: verified },
    { label: notGiven ? "Not given" : "Given", done: given },
  ];
  // The step the order is sitting on. It waits with an amber hourglass; only a step that really happened gets a
  // tick. A dose recorded as not given is finished, so nothing is left waiting on it.
  const at = stopped || notGiven ? -1 : steps.findIndex((s) => !s.done);
  const waitingOnPharmacy = signed && !verified && !stopped && !notGiven && !given;
  const where = stopped ? `Order ${a.status}. Nothing will be given.`
    : !signed ? "Waiting for a doctor’s signature"
    : notGiven ? (give?.payload?.not_needed
        ? "Order cancelled. Nothing was given."
        : `Not given${by}.`)
    : waitingOnPharmacy ? "Waiting for pharmacy. Do not give it yet."
    : !given ? "The ward can give it."
    : `Given${by}.`;
  return (
    <div className="rounded-[12px] bg-well px-3 py-2.5">
      <ol className="flex flex-wrap items-center gap-x-2 gap-y-1 text-caption">
        {steps.map((s, i) => (
          <li key={s.label} className="flex items-center gap-2">
            {i > 0 && <span aria-hidden className="relative h-0.5 w-4 overflow-hidden rounded-full bg-line-strong">
              <span className={cx("absolute inset-0 origin-left bg-ok transition-transform duration-500 ease-out", s.done ? "scale-x-100" : "scale-x-0")} />
            </span>}
            <span className={cx("flex items-center gap-1 font-semibold",
              stopped && i > 0 ? "text-muted line-through" : s.done ? "text-ok" : i === at ? "text-t2" : "text-muted")}>
              <Bump on={s.done}><Icon name={s.done ? "check_circle" : i === at ? "hourglass_top" : "radio_button_unchecked"} size={14} fill={s.done} /></Bump>{s.label}
            </span>
          </li>
        ))}
      </ol>
      <p className={cx("mt-1.5 flex items-start gap-1 text-caption", waitingOnPharmacy ? "font-semibold text-t2" : "text-ink-2")}>
        {waitingOnPharmacy && <Icon name="hourglass_top" size={14} className="mt-px shrink-0" />}{where}
      </p>
      {/* The urgent exception: the one case the record has to shout about, on every screen that shows the order. */}
      {early && (
        <p className="mt-1.5 flex items-start gap-1.5 rounded-[10px] border border-critical-line bg-critical-bg px-2.5 py-2 text-caption">
          <Icon name="warning" size={14} className="mt-px shrink-0 text-critical" fill />
          <span className="min-w-0">
            <span className="block font-semibold text-critical">Given before pharmacy checked it.</span>
            <span className="block text-ink-2">
              {early.by ?? "A nurse"} gave it{early.at ? `, ${ago(early.at)}` : ""}{early.reason ? `. Reason: ${early.reason}` : ""}
            </span>
          </span>
        </p>
      )}
    </div>
  );
}

// One re-check is enough for every card that opens at the same moment.
let lastRecheck = 0;

/** How long a draft has been waiting. Past half an hour it is amber, past two hours red: at that point the order
 *  is old enough that the patient's record may have moved on, and nobody should learn that from a grey caption. */
const WAIT_AMBER = 30;
const WAIT_RED = 120;

/** "03:14 · 12 min", and the date as well once it is not today's. A relative age on its own hides the clock: at
 *  3am an order drafted 17 days ago and one drafted 17 minutes ago read almost the same. */
function stamp(iso: string) {
  const d = new Date(iso);
  const m = minutesSince(iso);
  const sameDay = d.toDateString() === new Date().toDateString();
  const day = sameDay ? "" : `${d.toLocaleDateString("en-GB", { day: "numeric", month: "short" })} `;
  return `${day}${clock(iso)} · ${m < 1 ? "just now" : m < 60 ? `${m} min` : duration(m)}`;
}

/** The time that would go on the signature: the clock first, then the day, so it is read the way it is spoken. */
function signTime(ms: number) {
  const d = new Date(ms);
  return `${clock(d.toISOString())} · ${d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" })}`;
}

export function ApprovalCard(props: { a: Approval; compact?: boolean; onDone?: () => void }) {
  // Keyed on the suggestion, so a new suggestion never reuses the last one's chosen level, bed or reject reason.
  return <ApprovalCardBody key={props.a.id} {...props} />;
}

function ApprovalCardBody({ a, compact = false, onDone }: { a: Approval; compact?: boolean; onDone?: () => void }) {
  const { role, persona, patient, reload, agents, go } = useHeal();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [open, setOpen] = useState(!compact);
  const d = describeApproval(a);
  const p = a.payload;
  const mine = a.required_role === role;
  const medicine = a.action === "medication_order";
  const agent = agents.find((x) => x.name === a.requested_by_agent)?.display_name ?? a.requested_by_agent;
  const { data: alerts, loading: genesLoading } = useGeneAlertState();
  const genes = medicine ? genesFor(alerts, a.patient_id) : [];
  const pat = patient(a.patient_id);

  // Check the order again when the card opens: a gene result, an eGFR or an allergy may have changed since it was drafted.
  const live = medicine && a.status === "pending" && mine;
  const [rechecked, setRechecked] = useState(!live);
  useEffect(() => {
    if (!live) { setRechecked(true); return; }
    // Another card asked a moment ago, so the answer in hand is seconds old and a second request would only
    // delay the same reply.
    if (Date.now() - lastRecheck < 3000) { setRechecked(true); return; }
    lastRecheck = Date.now();
    let on = true;
    reload().finally(() => { if (on) setRechecked(true); });
    return () => { on = false; };
  }, [live, a.id, reload]);

  // The verdict comes from the re-check and from the patient's gene results, and both land after the first paint.
  // Until they are in, this card shows no verdict and nothing to sign: a headline that turns into "blocked", and a
  // button set that changes under the hand, is how the wrong button gets pressed at 3am.
  const checking = live && (!rechecked || genesLoading);

  const geneHit = medicine ? geneFindingFor(genes, String(p.drug ?? "")) : undefined;
  const checks = medicine ? orderChecks(a, geneHit, pat) : [];
  const safety = a.safety ?? null;
  const stale = Boolean(safety?.stale);
  const blocked = medicine
    ? Boolean(p.contraindicated) || Boolean(safety?.blocked) || checks.some((c) => c.state === "blocked")
    : Boolean(p.contraindicated);
  // Everything the rule says, in the rule's own words, before anything the model wrote.
  // A sentence the check list below prints word for word is left to the check list, so it is read once.
  const reasons: string[] = notInChecks([
    ...(Array.isArray(p.warnings) ? (p.warnings as string[]) : []),
    ...(safety?.reasons ?? []).filter((r) => !(p.warnings ?? []).includes(r)),
  ], checks);

  // The suggestion is a starting point: the person can pick another triage level or bed, or say why they reject it.
  const [level, setLevel] = useState<number | null>(a.action === "triage_level" ? Number(p.level) : null);
  const [bedId, setBedId] = useState<number | null>(a.action === "bed_assignment" ? Number(p.bed_id) : null);
  const [why, setWhy] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState(false);
  const [words, setWords] = useState(""); // the person's own words, kept with the decision
  const [noting, setNoting] = useState(false);
  const doc = documentOf(a);
  // Signing is a two-stage commit: the first press opens a strip naming what is being signed, for which patient,
  // by whom and at what time; only the second press writes it. Nothing offers to undo it afterwards, because
  // nothing can: the server has approve and reject and no un-approve (api/app/routers/clinical.py).
  const [confirming, setConfirming] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  // The strip shows the time this would be signed, so it keeps up while the strip sits open. A clock that stopped
  // when the strip opened would put a time on an attestation that is not the time of the signature.
  useEffect(() => {
    if (!confirming) return;
    setNowMs(Date.now());
    const t = setInterval(() => setNowMs(Date.now()), 15_000);
    return () => clearInterval(t);
  }, [confirming]);
  // Pressing Reject moves the keyboard to the reasons it just opened, instead of leaving it behind on the button.
  const firstReason = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (rejecting) firstReason.current?.focus(); }, [rejecting]);
  async function decide(decision: "approve" | "reject") {
    setBusy(true);
    setErr(null);
    const changes = decision !== "approve" ? null
      : a.action === "triage_level" && level !== Number(p.level) ? { level }
      : a.action === "bed_assignment" && bedId && bedId !== Number(p.bed_id) ? { bed_id: bedId } : null;
    try {
      // `decided_by` is the name the record keeps, so it is the name the confirm strip shows: what was attested
      // to and what is written down have to be the same words.
      await post(`/api/approvals/${a.id}/${decision}`, { decided_by: persona.name, role, changes, note: [decision === "reject" ? why : null, words.trim()].filter(Boolean).join(". ") || null });
      setConfirming(false);
      await reload();
      onDone?.();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const decided = a.status !== "pending";
  const unsafe = medicine && (blocked || stale);
  // The verdict is only a verdict once the checks are in. Until then the card says nothing about safety either way.
  const verdict = checking ? null : blocked ? "blocked" : "ready";
  const waited = minutesSince(a.created_at);
  const late = decided ? null : waited >= WAIT_RED ? "red" : waited >= WAIT_AMBER ? "amber" : null;
  return (
    <article className={cx(
      "animate-rise rounded-xl border bg-surface",
      decided || checking ? "border-line" : blocked ? "border-critical-line" : "border-t2-line",
      // How long it has been waiting, drawn on the left edge of the card where the eye enters it.
      late && "border-l-[3px]",
      late === "red" ? "border-l-critical" : late === "amber" ? "border-l-t2-edge" : "",
    )}>
      <div className={cx("rounded-t-xl px-4 py-3", checking ? "bg-well/60" : decided ? "" : blocked ? "bg-critical-bg/60" : "bg-t2-bg/70")}>
        <div className="flex items-center justify-between gap-2 text-caption text-muted">
          <span className="flex min-w-0 items-center gap-1.5">
            <Mascot size={18} still />
            <span className="truncate">{agent} suggests</span>
          </span>
          <span className="flex items-center gap-2">
            <span title={new Date(a.created_at).toLocaleString("en-GB")}
              className={cx("tnum", late === "red" ? "font-semibold text-critical" : late === "amber" ? "font-semibold text-t2" : "")}>
              {stamp(a.created_at)}{late ? " waiting" : ""}
            </span>
            {decided ? <Pill tone={a.status === "approved" ? "ok" : "critical"} icon={a.status === "approved" ? "check" : "block"}>{a.status === "approved" ? "Signed" : titleCase(a.status)}</Pill>
              : !mine ? <span className="font-medium">Needs a signature</span> : null}
          </span>
        </div>
        <div className="mt-1.5 flex items-start gap-2">
          <Icon name={checking ? "hourglass_top" : blocked ? "block" : d.icon} size={20}
            className={cx("mt-px", verdict === "blocked" ? "text-critical" : "text-ink-2")} />
          <div className="min-w-0">
            <h3 className={cx("text-title font-semibold", verdict === "blocked" && "text-critical")}>
              {verdict === "blocked" && medicine ? "Unsafe medicine blocked" : d.title}
            </h3>
            {checking && <p className="text-body font-medium text-ink-2">Checking genes, kidneys and allergies…</p>}
            {verdict === "blocked" && medicine && <p className="text-body font-medium text-critical">Do not give {p.drug} to this patient.</p>}
            <div className="mt-1"><PatientLine p={pat} size="sm" /></div>
            {/* On a medicine card the check list below carries the prose, so the chip is evidence only. */}
            {genes.length > 0 && <GeneChips items={genes} detail={!medicine} className="mt-1.5" />}
          </div>
        </div>
      </div>

      <div className="space-y-3 px-4 py-3">
        {/* The signer sees all four facts here, without opening the patient. */}
        {/* Three facts in one grammar. The allergy chip is not repeated here: the patient header above this card
            already carries it, and three copies of the same chip on one screen read as three different facts. */}
        {medicine && pat && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-caption">
            <AllergyValue p={pat} />
            <KidneyValue p={pat} />
            <span><span className="text-muted">Weight </span>{pat.weight_kg == null ? "not recorded" : `${pat.weight_kg} kg`}</span>
          </div>
        )}
        {!checking && reasons.length > 0 && (
          <div className="flex items-start gap-2 rounded-lg bg-critical-bg px-3 py-2 text-critical">
            <Icon name="warning" size={16} className="mt-px shrink-0" fill />
            <span className="min-w-0">{reasons.map((w) => <span key={w} className="block">{w}</span>)}</span>
          </div>
        )}
        {!checking && medicine && stale && (
          <p className="flex items-start gap-2 rounded-lg border border-t2-line bg-t2-bg px-3 py-2 text-body font-semibold text-t2">
            <Icon name="error" size={16} className="mt-px shrink-0" fill />
            The record changed, so this dose no longer matches. Reject it and draft again.
          </p>
        )}
        {/* When it is blocked the headline and the line under the buttons already say what to do: say it once.
            While the checks are still running the row is held empty rather than filled with a verdict that is
            about to change. */}
        {medicine && (checking
          ? <div aria-hidden className="scan h-[68px] rounded-[12px] bg-well" />
          : <CheckGrid checks={checks} hideAdvice={blocked} />)}
        {medicine && <OrderTrack a={a} />}
        {a.action === "imaging_order" && p.reason && <p className="text-ink-2">{p.reason}</p>}
        {open && (p.steps || p.reasons) && (
          <div className="rounded-lg bg-well px-3 py-2.5">
            <p className="mb-1.5 flex items-center gap-1.5 text-label font-semibold uppercase text-faint">
              <Icon name="function" size={14} /> Working {a.action === "triage_level" && <span className="normal-case tracking-normal">· score {p.score}</span>}
            </p>
            <ol className="space-y-1 text-body text-ink-2">
              {(p.steps ?? p.reasons).map((s: string, i: number) => (
                <li key={s} className="flex gap-2"><span className="w-4 shrink-0 text-faint tnum">{i + 1}</span>{s}</li>
              ))}
              {p.reasons?.length === 0 && <li className="text-muted">All observations within normal limits.</li>}
            </ol>
          </div>
        )}
        {/* When a rule blocks the medicine, the rule's words are the whole story: the model's are not shown. */}
        {/* The model's words are held back with everything else until the checks are in: shown now and taken away
            when the verdict lands is the same flip the rest of the card avoids. */}
        {doc.length > 0 && (
          <div className="max-h-[420px] space-y-3 overflow-y-auto rounded-[12px] border border-line bg-surface px-3.5 py-3 scrollbar-thin" tabIndex={0} role="group" aria-label="What you are signing">
            {doc.map(([head, text]) => (
              <div key={head ?? "text"}>{head && <p className="mb-0.5 text-caption font-semibold text-muted">{head}</p>}<p className="whitespace-pre-wrap text-body text-ink">{text}</p></div>
            ))}
          </div>
        )}
        {open && a.rationale && a.action !== "imaging_order" && !doc.length && !unsafe && !checking && (
          <p className="border-l-2 border-line pl-3 text-body italic text-muted">{a.rationale}</p>
        )}
        {compact && (p.steps || p.reasons) && (
          <button onClick={() => setOpen(!open)} className="flex items-center gap-1 text-caption font-medium text-muted hover:text-ink">
            <Icon name={open ? "expand_less" : "expand_more"} size={16} /> {open ? "Hide" : "Show"} working
          </button>
        )}
        {err && <ErrorNote error={err} />}

        {!decided && mine && a.action === "triage_level" && (
          <div>
            <p className="mb-1.5 text-caption font-medium text-ink-2">Level to confirm <span className="font-normal text-faint">(suggested {p.level})</span></p>
            <div className="grid grid-cols-5 gap-1.5">
              {[1, 2, 3, 4, 5].map((l) => (
                <button key={l} type="button" aria-pressed={level === l} onClick={() => setLevel(l)} title={TRIAGE_NAME[l]}
                  className={cx("fx-toggle rounded-[10px] border px-1 py-1.5 text-center", level === l ? "border-primary bg-primary-soft" : "border-line hover:border-line-strong")}>
                  <span className="block text-title font-bold tnum">{l}</span><span className="block truncate text-caption text-muted">{TRIAGE_NAME[l]}</span>
                </button>
              ))}
            </div>
          </div>
        )}
        {!decided && mine && a.action === "bed_assignment" && (
          <BedPicker value={bedId} onChange={setBedId} patientId={a.patient_id} label="Bed to confirm" />
        )}
        {/* Sign and Reject only. The reasons open in place on Reject, so they are not in the way of every
            approval. Chips are 24px tall, 44px to a finger (.tap), real buttons, and take the app's focus ring. */}
        {!decided && mine && !checking && rejecting && (
          <div role="group" aria-label="Why you are rejecting it" className="animate-rise flex flex-wrap items-center gap-1.5">
            <span className="text-caption text-ink-2">Reason</span>
            {["Not indicated", "Wrong patient", "Already done", "Will do it differently", ...(unsafe ? ["Blocked by a safety check"] : [])].map((r, i) => (
              <button key={r} type="button" ref={i === 0 ? firstReason : undefined} aria-pressed={why === r} onClick={() => setWhy(why === r ? null : r)}
                className={cx("tap inline-flex min-h-6 items-center rounded-[6px] border px-2 text-caption",
                  why === r ? "border-critical-line bg-critical-bg text-critical" : "border-line text-muted hover:text-ink")}>{r}</button>
            ))}
            <input value={words} onChange={(e) => setWords(e.target.value)} maxLength={300} aria-label="Your own reason" placeholder="Or write your own reason" className={cx(inputCls, "mt-1 basis-full")} />
          </div>
        )}
        {/* The second stage of the signature: what is being signed, for whom, by whom, and at what time. The name
            here is the name the server records as the signer. */}
        {!decided && mine && confirming && (
          <div className="animate-rise grid gap-2 rounded-[12px] border border-primary-line bg-primary-soft/50 px-3.5 py-3">
            <p className="text-caption font-semibold uppercase tracking-[0.06em] text-faint">You are about to sign</p>
            <dl className="grid gap-1 text-body">
              <div className="flex gap-2">
                <dt className="w-[86px] shrink-0 text-muted">Medicine</dt>
                <dd className="min-w-0 font-semibold">{d.title}</dd>
              </div>
              <div className="flex gap-2">
                <dt className="w-[86px] shrink-0 text-muted">Patient</dt>
                <dd className="min-w-0 font-semibold">
                  {pat ? <>{pat.full_name}<span className="ml-1.5 font-normal text-muted tnum">{age(pat.date_of_birth)}{pat.sex} · {pat.mrn}</span></> : "Unknown patient"}
                </dd>
              </div>
              <div className="flex gap-2">
                <dt className="w-[86px] shrink-0 text-muted">Signed by</dt>
                <dd className="min-w-0 font-semibold">
                  {persona.name}{persona.title && <span className="ml-1.5 font-normal text-muted">{persona.title}</span>}
                </dd>
              </div>
              <div className="flex gap-2">
                <dt className="w-[86px] shrink-0 text-muted">Time</dt>
                <dd className="min-w-0 tnum">{signTime(nowMs)}</dd>
              </div>
            </dl>
            <input value={words} onChange={(e) => setWords(e.target.value)} maxLength={300} aria-label="Note for the record" placeholder="Add a note for the record (optional)" className={inputCls} />
            <p className="flex items-center gap-1 text-caption font-semibold text-ink-2">
              This cannot be undone.<Info text="Once signed, only pharmacy can send it back, and only before the dose is given." label="What happens after signing" />
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="primary" icon="check" disabled={busy} onClick={() => decide("approve")}>{busy ? "Signing…" : "Sign"}</Button>
              <Button variant="ghost" disabled={busy} onClick={() => { setConfirming(false); setWords(""); }}>Cancel</Button>
            </div>
          </div>
        )}
        {!decided && mine && !medicine && !rejecting && noting && (
          <input autoFocus value={words} onChange={(e) => setWords(e.target.value)} maxLength={300} aria-label="Note for the record" placeholder="Add a note for the record (optional)" className={cx(inputCls, "animate-rise")} />
        )}
        {!decided && !(mine && confirming) && (
          <div className="flex flex-wrap items-center gap-2 pt-1">
            {!mine ? (
              <span className="flex items-center gap-1.5 text-caption text-muted">
                <Icon name="hourglass_top" size={15} /> Waiting for {ROLE_LABEL[a.required_role] ?? a.required_role} sign-off
              </span>
            ) : checking ? (
              <span className="flex items-center gap-1.5 text-caption text-ink-2">
                <Icon name="hourglass_top" size={15} /> You can sign when the checks finish.
              </span>
            ) : rejecting ? (
              <>
                <Button variant="danger" icon="block" className="border border-critical-line bg-critical-bg" disabled={busy} onClick={() => decide("reject")}>{medicine || a.action === "imaging_order" ? "Reject order" : "Reject"}</Button>
                <Button variant="ghost" disabled={busy} onClick={() => { setRejecting(false); setWhy(null); setWords(""); }}>Keep it for now</Button>
              </>
            ) : (
              <>
                {!unsafe && (
                  <Button variant="primary" icon="check" disabled={busy}
                    onClick={() => (medicine ? setConfirming(true) : decide("approve"))}>
                    {medicine ? "Sign for this medicine"
                      : a.action === "triage_level" && level !== Number(p.level) ? `Approve as level ${level}`
                      : a.action === "bed_assignment" && bedId !== Number(p.bed_id) ? "Sign with this bed" : "Sign"}
                  </Button>
                )}
                {/* Reject is red wherever it appears, and mint is only ever sign-or-proceed. Two pills the same
                    mint, one reading Approve and the next Reject, is a wrong-button hazard on a night shift. */}
                <Button variant="danger" icon="block" className={cx(unsafe && "border border-critical-line bg-critical-bg")}
                  disabled={busy} onClick={() => setRejecting(true)}>Reject</Button>
                {!medicine && !noting && <Button variant="ghost" icon="edit_note" disabled={busy} onClick={() => setNoting(true)}>Add a note</Button>}
                {unsafe && a.patient_id != null && (
                  <Button icon="medication" onClick={() => { openOnClinical(a.patient_id!); go("patient", a.patient_id!); }}>Choose another medicine</Button>
                )}
                {unsafe && (
                  <span className="text-caption text-ink-2">
                    {blocked
                      ? "Blocked. It cannot be signed."
                      : "Out of date. It cannot be signed."}
                  </span>
                )}
              </>
            )}
          </div>
        )}
        {decided && a.decided_by && (
          <p className="text-caption text-muted">
            {a.status === "approved" ? "Signed" : titleCase(a.status)} by {a.decided_by}{a.decided_at ? `, ${ago(a.decided_at)}` : ""}
            {a.decision_note && <span className="mt-1 block text-body text-ink-2">“{a.decision_note}”</span>}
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
          <p className="text-caption text-muted tnum">{p.mrn} · DOB {new Date(p.date_of_birth).toLocaleDateString("en-GB")}</p>
        </div>
      </div>
      {allergies && <AllergyTag p={p} />}
      {extra}
    </div>
  );
}

export { TriagePill };
