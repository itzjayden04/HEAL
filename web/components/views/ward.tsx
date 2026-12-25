"use client";
import { useState } from "react";
import { patch, post } from "@/lib/api";
import { age, clock, duration, minutesSince, titleCase } from "@/lib/format";
import { ROLE_LABEL } from "@/lib/roles";
import { dueOf, overdue } from "@/lib/schedule";
import { useHeal } from "@/lib/store";
import type { Bed, Encounter, StepField, Task, Vitals } from "@/lib/types";
import { PatientBanner, VitalsGrid } from "../clinical";
import { FlowLines, HalfGauge, PinBar, StackBar } from "../charts";
import { BED_LOOK, BED_ORDER, bedParts, FloorMap } from "../floor";
import { usePulse } from "./admin-home";
import { answerLines, BedPicker, ChoiceForm } from "../stay";
import { toast } from "@/lib/toast";
import { news, SCORED, type News } from "@/lib/vitals";
import { useApi } from "@/lib/useApi";
import type { Answers } from "./steps";
import type { Directory } from "./inbox";
import { doseNotGiven, doseWasGiven, isDoseTask, PHARMACY_WAIT, pharmacyVerified, waitingForPharmacy } from "@/lib/dose";
import { allergyStatusOf, allergyValue, genesFor, useGeneAlerts } from "../genes";
import { blockerFor } from "./profile";
import { SkeletonForm } from "../skeleton";
import {
  AllergyChip, Avatar, Button, Card, cx, Empty, ErrorNote, Field, Icon, Info, inputCls, PageHeader, Pill, Segmented, Skeleton,
} from "../ui";

const WARDS = ["Ward 3A", "Ward 3B"];

/** No score is neutral, never the green "all well" tone. */
const newsTone = (n: News): "critical" | "warn" | "ok" | "neutral" =>
  n.score == null ? "neutral" : n.score >= 5 ? "critical" : n.score >= 3 ? "warn" : "ok";
/** Short label for a tile or a row. */
const newsLabel = (n: News) =>
  n.score == null ? (n.missing.length === SCORED.length ? "No vitals" : "Some vitals missing") : `NEWS ${n.score}`;
/** The same thing in a sentence, for the handover. */
const newsSentence = (n: News) =>
  n.score == null
    ? (n.missing.length === SCORED.length
      ? "No vitals recorded, so there is no NEWS."
      : `No NEWS: ${n.missing.join(", ")} not recorded.`)
    : `NEWS ${n.score}${n.consciousness ? "" : " (consciousness not included, no GCS on record)"}.`;
const newsTitle = (n: News) => (n.missing.length ? `Not recorded: ${n.missing.join(", ")}` : undefined);

const BED_STYLE: Record<string, { label: string; icon: string; cls: string }> = {
  free: { label: "Ready", icon: "check_circle", cls: "text-ok" },
  cleaning: { label: "Cleaning", icon: "mop", cls: "text-t1" },
  reserved: { label: "Held for a patient", icon: "event_seat", cls: "text-sys-purple" },
  blocked: { label: "Out of service", icon: "block", cls: "text-faint" },
};

// ---------------------------------------------------------------- my ward
export function Ward() {
  const { beds, encounters, patient, tasks, role, go } = useHeal();
  // Every inpatient ward on the bed board, not a fixed pair: the nurse picks theirs.
  const wards = [...new Set(beds.map((b) => b.ward))].filter((w) => !w.startsWith("ED"));
  const [ward, setWard] = useState(WARDS.find((w) => wards.includes(w)) ?? wards[0] ?? WARDS[0]);
  const wardBeds = beds.filter((b) => b.ward === ward);
  const encFor = (b: Bed) => encounters.find((e) => e.bed_id === b.id);
  const occupied = wardBeds.filter((b) => b.status === "occupied");
  const mine = tasks.filter((t) => t.assigned_role === role && t.status !== "done");
  // The open tasks for this nurse on the ward they are looking at, worst timing first.
  const wardBedIds = new Set(wardBeds.map((b) => b.id));
  const here = mine
    .filter((t) => {
      if (t.encounter_id == null) return true;
      const e = encounters.find((x) => x.id === t.encounter_id);
      return !!e && e.bed_id != null && wardBedIds.has(e.bed_id);
    })
    .sort((a, b) => Number(overdue(b)) - Number(overdue(a)) || (+(dueOf(a) ?? Infinity)) - (+(dueOf(b) ?? Infinity)) || a.id - b.id);

  return (
    <>
      <PageHeader eyebrow="Inpatient" title={ward} help="Tap a bed to open the patient."
        actions={wards.length > 4
          ? <select value={ward} onChange={(e) => setWard(e.target.value)} aria-label="Ward" className="h-9 rounded-full border border-line bg-surface px-3 text-body">{wards.map((w) => <option key={w}>{w}</option>)}</select>
          : <Segmented value={ward} onChange={setWard} options={wards.map((w) => ({ id: w, label: w.replace("Ward ", "") }))} />} />
      <DosesDue ward={ward} bedIds={wardBedIds} />
      <div className="mb-5 grid gap-4 @4xl/page:grid-golden">
        <section className="tint tint-fill rounded-card p-4 shadow-card animate-rise">
          <h2 className="flex items-center gap-1.5 text-title font-semibold">{ward}, bed by bed<Info label="About this map" below text="A drawing to find beds by, not a floor plan. Tap a bed to open its patient." /></h2>
          <FloorMap key={ward} ward={ward} only={ward} bed={null} onBed={(id) => { const e = encounters.find((x) => x.bed_id === id); if (e) go("patient", e.patient_id); }} />
          <div className="mt-1"><StackBar height={14} label={ward} parts={bedParts(wardBeds)} /></div>
        </section>
        <div className="grid content-start gap-4 @xl/page:grid-cols-2 @4xl/page:grid-cols-1">
          <Card title="Occupancy">
            <HalfGauge value={occupied.length / Math.max(1, wardBeds.length)} big={`${occupied.length}/${wardBeds.length}`} small={`${wardBeds.filter((b) => b.status === "free").length} ready now`} />
          </Card>
          <Card title="Sickest first" info="NEWS" action={mine.length > 0 ? <Button size="sm" variant="ghost" onClick={() => go("tasks")}>{mine.length} open task{mine.length === 1 ? "" : "s"}</Button> : undefined}>
            {!occupied.length && <p className="text-muted">Nobody in this ward.</p>}
            <div className="space-y-2.5">
              {occupied.map((b) => ({ b, n: news(encFor(b)?.vitals ?? {}) })).sort((x, y) => (y.n.score ?? 99) - (x.n.score ?? 99)).slice(0, 6).map(({ b, n }) => (
                <PinBar key={b.id} label={<><span className="mr-1.5 font-mono text-caption text-muted">{b.label}</span>{patient(b.patient_id)?.full_name}</>} value={n.score ?? 0} total={18}
                  tone={n.score != null && n.score >= 5 ? "critical" : undefined} words={newsLabel(n)} onClick={() => { const e = encFor(b); if (e) go("patient", e.patient_id); }} />
              ))}
            </div>
          </Card>
        </div>
      </div>

      <div className="grid gap-5 @5xl/page:grid-golden">
        <div className="grid grid-fill-52 gap-3">
          {wardBeds.map((b) => {
            const e = encFor(b);
            const p = patient(e?.patient_id);
            if (!e || !p) {
              const s = BED_STYLE[b.status] ?? { label: titleCase(b.status), icon: "help", cls: "text-muted" };
              return (
                <div key={b.id} className="flex min-h-[132px] flex-col justify-between rounded-xl border border-dashed border-line bg-transparent p-3.5">
                  <span className="whitespace-nowrap font-mono text-caption font-semibold text-muted">{b.label}</span>
                  <span className={cx("flex items-center gap-1.5 text-caption", s.cls)}><Icon name={s.icon} size={16} /> {s.label}</span>
                </div>
              );
            }
            const n = news(e.vitals);
            const open = tasks.filter((t) => t.encounter_id === e.id && t.status !== "done").length;
            return (
              <button key={b.id} onClick={() => go("patient", p.id)}
                className={cx("animate-rise flex min-h-[132px] flex-col rounded-xl border bg-surface p-3.5 text-left shadow-card transition-all hover:-translate-y-px hover:shadow-float",
                  n.score != null && n.score >= 5 ? "border-critical-line" : "border-line")}>
                <div className="flex items-center justify-between gap-1.5">
                  <span className="whitespace-nowrap font-mono text-caption font-semibold text-ink-2">{b.label}</span>
                  <span title={newsTitle(n)}><Pill tone={newsTone(n)}>{newsLabel(n)}</Pill></span>
                </div>
                <p className="mt-2 truncate font-semibold">{p.full_name} <span className="font-normal text-muted">{age(p.date_of_birth)}{p.sex}</span></p>
                <p className="truncate text-caption text-muted">{e.chief_complaint}</p>
                <div className="mt-auto flex items-start justify-between gap-2 pt-3 text-caption text-muted">
                  {/* every allergy, never just the first: a warning is not shortened */}
                  {p.allergies.length
                    ? <span className="flex min-w-0 items-start gap-1 font-medium capitalize text-critical"><Icon name="warning" size={14} className="mt-px shrink-0" /><span className="min-w-0 break-words">{p.allergies.map((a) => (a.length <= 5 ? a.toUpperCase() : a)).join(", ")}</span></span>
                    : <span>Day {Math.max(1, Math.round(minutesSince(e.arrived_at) / 1440))}</span>}
                  {open > 0 && <span className="flex shrink-0 items-center gap-1"><Icon name="checklist" size={14} />{open}</span>}
                </div>
              </button>
            );
          })}
        </div>

        <Card title="Open tasks on this ward" icon="alarm" bodyClass="px-2 pb-2" action={<Button size="sm" variant="ghost" onClick={() => go("tasks")}>All tasks</Button>}>
          {here.length === 0 && <p className="px-2 py-4 text-muted">Nothing open for you on {ward}.</p>}
          <ul>
            {here.map((t) => {
              const waiting = waitingForPharmacy(t);
              const who = patient(encounters.find((e) => e.id === t.encounter_id)?.patient_id)?.full_name;
              return (
                <li key={t.id}>
                  {/* a row you can act on: it opens the task itself, instead of making the nurse find it again */}
                  <button onClick={() => go("tasks", t.id)} className="flex w-full items-start gap-3 rounded-lg px-2 py-2.5 text-left hover:bg-well">
                    <Icon name={waiting ? "hourglass_top" : t.status === "in_progress" ? "progress_activity" : "radio_button_unchecked"}
                      size={18} className={cx("mt-px", waiting ? "text-t2" : "text-muted")} />
                    <span className="min-w-0 flex-1">
                      <span className="block">{t.title}</span>
                      <span className="text-caption text-muted">
                        {who ?? "Ward"}
                        {t.payload?.due_at && <> · <span className={cx(overdue(t) && "font-semibold text-critical")}>{overdue(t) ? "Overdue" : "Due"} {clock(t.payload.due_at)}</span></>}
                        {/* Green is the pharmacist's own flag, never "this task is not waiting". */}
                        {t.payload?.approval_id && <> · {pharmacyVerified(t) ? <span className="text-ok">Verified, ready to give</span>
                          : waiting ? <span className="font-medium text-t2">Waiting for pharmacy</span>
                          : <span className="text-muted">Pharmacy did not check this order</span>}</>}
                      </span>
                    </span>
                    <Icon name="chevron_right" size={16} className="mt-0.5 shrink-0 text-faint" />
                  </button>
                </li>
              );
            })}
          </ul>
          <div className="mt-1 grid grid-cols-2 gap-2 border-t border-line px-2 pt-3">
            <Button size="sm" icon="sync_alt" onClick={() => go("handover")}>Handover</Button>
            <Button size="sm" icon="logout" onClick={() => go("discharges")}>Discharges</Button>
          </div>
        </Card>
      </div>
    </>
  );
}

/** The nurse's one safety-critical question is "may I give this?", so the screen they land on answers it before
 *  the bed board does. Every dose still to give is listed with the pharmacy check it has, or has not: silence is
 *  never read as safe, and the row opens the record sheet where the dose is recorded. */
function DosesDue({ ward, bedIds }: { ward: string; bedIds: Set<number> }) {
  const { tasks, encounters, patient, bed, go } = useHeal();
  const alerts = useGeneAlerts();
  const encOf = (t: Task) => encounters.find((e) => e.id === t.encounter_id);
  // Still to give: the order was not cancelled, nothing was recorded against it, and the task is open.
  const due = tasks
    .filter((t) => isDoseTask(t) && t.status !== "done" && !doseWasGiven(t) && !doseNotGiven(t))
    .filter((t) => { const e = encOf(t); return !!e && e.bed_id != null && bedIds.has(e.bed_id); })
    .sort((a, b) => Number(overdue(b)) - Number(overdue(a)) || (+(dueOf(a) ?? Infinity)) - (+(dueOf(b) ?? Infinity)) || a.id - b.id);
  const unverified = due.filter((t) => !pharmacyVerified(t)).length;

  return (
    <Card title="Doses due" className="mb-5" bodyClass="px-2 pb-2"
      action={due.length === 0 ? null : unverified > 0
        ? <Pill tone="warn" icon="warning">{unverified} not verified</Pill>
        : <Pill tone="ok" icon="verified">All verified</Pill>}>
      {due.length === 0 && <p className="px-2 py-4 text-muted">No doses due on {ward}.</p>}
      <ul>
        {due.map((t) => {
          const e = encOf(t)!;
          const p = patient(e.patient_id);
          const b = bed(e.bed_id);
          const verified = pharmacyVerified(t);
          // The patient's own gene and allergy record outranks the pharmacy stamp: both are said, the block first.
          const bad = p ? blockerFor(t, genesFor(alerts, p.id), p) : null;
          return (
            <li key={t.id}>
              <button onClick={() => go("tasks", t.id)} className={cx("flex w-full items-start gap-3 rounded-lg px-2 py-2.5 text-left",
                bad?.blocked ? "bg-critical-bg" : "hover:bg-well")}>
                <span className="w-11 shrink-0 pt-0.5 font-mono text-caption font-semibold text-ink-2">{b?.label ?? "–"}</span>
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">{t.title}</span>
                  <span className="block truncate text-caption text-muted">
                    {p?.full_name ?? "Ward"}
                    {t.payload?.due_at && <> · <span className={cx(overdue(t) && "font-semibold text-critical")}>{overdue(t) ? "Overdue" : "Due"} {clock(t.payload.due_at)}</span></>}
                  </span>
                  {/* The stamp is the pharmacist's own flag, never "the task is open". */}
                  <span className="mt-1 flex flex-wrap items-center gap-1.5">
                    {bad && <Pill tone={bad.blocked ? "critical" : "warn"} icon={bad.blocked ? "block" : "warning"}>{bad.word}</Pill>}
                    {verified
                      ? <Pill tone="ok" icon="verified">Verified by pharmacy</Pill>
                      : <span title={PHARMACY_WAIT}><Pill tone="warn" icon="warning">Not verified — do not give</Pill></span>}
                  </span>
                  {bad && <span className="mt-0.5 block text-caption text-ink-2">{bad.rule}</span>}
                </span>
                <Icon name="chevron_right" size={16} className="mt-1 shrink-0 text-faint" />
              </button>
            </li>
          );
        })}
      </ul>
      {due.length > 0 && <p className="px-2 pt-2 pb-1 text-caption text-muted">Open a dose to record it.</p>}
    </Card>
  );
}

// ---------------------------------------------------------------- handover (SBAR)
export function Handover() {
  const { encounters, patient, tasks, bed } = useHeal();
  const ward = encounters.filter((e) => e.department === "ward").sort((a, b) => (bed(a.bed_id)?.label ?? "").localeCompare(bed(b.bed_id)?.label ?? ""));
  const [sel, setSel] = useState<number | null>(null);
  const e = ward.find((x) => x.id === sel) ?? ward[0];
  if (!e) return <Empty icon="bed" title="No inpatients" />;
  const p = patient(e.patient_id)!;
  const open = tasks.filter((t) => t.encounter_id === e.id && t.status !== "done");
  const n = news(e.vitals);
  const v = e.vitals;
  const num = (x: number | undefined, unit = "") => (x == null ? "not recorded" : `${x}${unit}`);
  // An empty allergy list means nobody has written one down. Only allergies_confirmed turns it into a fact,
  // and until the field reaches this screen the handover says the safer of the two.
  const allergyStatus = (p as { allergy_status?: string }).allergy_status;
  const allergyLine = p.allergies.length ? `Allergic to ${p.allergies.join(", ")}.`
    : allergyStatus === "none_confirmed" ? "No known allergies, confirmed."
    : "Allergies not confirmed. Please ask the patient.";
  const sbar = [
    ["S", "Situation", `${p.full_name}, ${age(p.date_of_birth)}${p.sex}, in ${bed(e.bed_id)?.label}. Admitted with ${e.chief_complaint?.toLowerCase()}, day ${Math.max(1, Math.round(minutesSince(e.arrived_at) / 1440))}.`],
    ["B", "Background", `${allergyLine} Weight ${p.weight_kg == null ? "not recorded" : `${p.weight_kg} kg`}, eGFR ${p.egfr ?? "not recorded"}${(p.egfr ?? 99) < 30 ? " (renal dosing applies)" : ""}.`],
    ["A", "Assessment", `${newsSentence(n)} HR ${num(v.hr)}, BP ${v.sbp == null && v.dbp == null ? "not recorded" : `${v.sbp ?? "–"}/${v.dbp ?? "–"}`}, RR ${num(v.rr)}, SpO₂ ${num(v.spo2, "%")}, temp ${num(v.temp, "°C")}.`],
    ["R", "Recommendation", open.length ? `Outstanding: ${open.map((t) => t.title.toLowerCase()).join("; ")}.` : "No outstanding tasks. Continue routine observations."],
  ];

  return (
    <>
      <PageHeader eyebrow="Inpatient" title="Shift handover" info="SBAR" help="Olive drafts it from the live record. Edit, tick the checklist, pick who takes over, then sign." />
      <div className="grid gap-5 @4xl/page:grid-golden-list">
        <Card bodyClass="p-2" className="self-start">
          {ward.map((x) => {
            const xp = patient(x.patient_id);
            return (
              <button key={x.id} onClick={() => setSel(x.id)}
                className={cx("flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left", x.id === e.id ? "bg-primary-soft/70" : "hover:bg-well")}>
                <span className="w-11 font-mono text-caption text-muted">{bed(x.bed_id)?.label}</span>
                <span className="min-w-0 flex-1 truncate font-medium">{xp?.full_name}</span>
                <span title={newsTitle(news(x.vitals))}><Pill tone={newsTone(news(x.vitals))}>{newsLabel(news(x.vitals))}</Pill></span>
              </button>
            );
          })}
        </Card>
        <HandoverForm key={e.id} e={e} sbar={sbar} />
      </div>
    </>
  );
}

/** The draft is a starting point: the nurse edits each line, ticks the standard handover items, picks who takes over
 *  and signs. The signed handover goes in the case folder and to the next nurse's Notifications. */
function HandoverForm({ e, sbar }: { e: Encounter; sbar: string[][] }) {
  const { patient, reload } = useHeal();
  const p = patient(e.patient_id)!;
  const { data: form, error: formError, loading: formLoading, reload: reloadForm } = useApi<{ fields: StepField[] }>("/api/handover/form");
  const dir = useApi<Directory>("/api/messages/directory").data;
  const [text, setText] = useState<Record<string, string>>(() => Object.fromEntries(sbar.map(([, h, t]) => [h, t])));
  const [answers, setAnswers] = useState<Answers>({});
  const [to, setTo] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [copied, setCopied] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const nurses = (dir?.people ?? []).filter((x) => /nurse|midwife/i.test(x.role_label));
  const others = (dir?.people ?? []).filter((x) => !nurses.includes(x));
  const person = (x: (typeof others)[number]) => <option key={x.username} value={x.username}>{x.name === x.role_label ? x.name : `${x.name} · ${x.role_label}`}</option>;
  const missing = (form?.fields ?? []).filter((f) => f.required && !answers[f.name]);
  // A handover is not signed off a checklist nobody could read: until it loads, Sign stays off.
  const checklistReady = !!form;

  async function sign() {
    setBusy(true); setErr(null);
    try {
      await post(`/api/encounters/${e.id}/handover`, { sbar: text, answers, handed_to: to || null });
      toast(to ? "Handover signed and sent" : "Handover signed into the case folder", "ok");
      setDone(true); await reload();
    } catch (x) {
      setErr(`Handover was not sent. Your text is still here. ${(x as Error).message}`);
      toast((x as Error).message, "error");
    } finally { setBusy(false); }
  }

  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <PatientBanner p={p} />
        <div className="flex items-center gap-2">
          <Pill tone="info" icon="description">Draft from record</Pill>
          <Button size="sm" icon={copied ? "check" : "content_copy"} onClick={() => {
            navigator.clipboard?.writeText(Object.entries(text).map(([h, t]) => `${h}: ${t}`).join("\n")).then(() => setCopied(true)).catch(() => {});
          }}>{copied ? "Copied" : "Copy"}</Button>
        </div>
      </div>
      <div className="mt-5 space-y-4">
        {sbar.map(([k, h]) => (
          <div key={k} className="flex gap-4">
            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-primary-soft font-semibold text-primary">{k}</span>
            <label className="min-w-0 flex-1">
              <span className="text-label font-semibold uppercase text-faint">{h}</span>
              <textarea rows={2} value={text[h] ?? ""} disabled={done} onChange={(ev) => setText({ ...text, [h]: ev.target.value })}
                className={cx(inputCls, "mt-1 h-auto resize-y py-2 text-body leading-6")} />
            </label>
          </div>
        ))}
      </div>
      {Object.keys(e.vitals).length > 0 && <div className="mt-6 border-t border-line pt-5"><VitalsGrid vitals={e.vitals} /></div>}
      <div className="mt-6 border-t border-line pt-5">
        <p className="mb-3 text-label font-semibold uppercase text-faint">Handover checklist</p>
        {form ? <ChoiceForm fields={form.fields} answers={answers} onChange={setAnswers} />
          : formError ? (
            <div className="space-y-2">
              <ErrorNote error="The handover checklist could not be loaded, so this handover cannot be signed yet." />
              <Button size="sm" icon="refresh" disabled={formLoading} onClick={reloadForm}>{formLoading ? "Trying…" : "Try again"}</Button>
            </div>
          ) : <SkeletonForm n={4} />}
      </div>
      <div className="mt-6 flex flex-wrap items-end justify-between gap-3 border-t border-line pt-5">
        <Field label="Hand over to" className="min-w-56 flex-1">
          <select value={to} disabled={done} onChange={(ev) => setTo(ev.target.value)} className={inputCls}>
            <option value="">Just file it in the case folder</option>
            {nurses.length > 0 && <optgroup label="Nursing">{nurses.map(person)}</optgroup>}
            {others.length > 0 && <optgroup label="Everyone else">{others.map(person)}</optgroup>}
          </select>
        </Field>
        {done ? <Pill tone="ok" icon="verified">Signed</Pill> : (
          <Button variant="primary" icon="draw" disabled={busy || !checklistReady || missing.length > 0} onClick={sign}>
            {busy ? "Signing…" : !checklistReady ? "Waiting for the checklist" : missing.length ? `Pick ${missing[0].label.toLowerCase()}` : to ? "Sign and send" : "Sign handover"}
          </Button>
        )}
      </div>
      {err && <div className="mt-3"><ErrorNote error={err} /></div>}
    </Card>
  );
}

// ---------------------------------------------------------------- discharge readiness
export function Discharges() {
  const { encounters, tasks, patient, bed, reload } = useHeal();
  const [pick, setPick] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const inpatient = (e: Encounter) => e.status !== "discharged" && (e.department === "ward" || /inpatient/i.test(e.encounter_type) || !!e.bed_id && e.department !== "ed");
  const planned = (e: Encounter) => tasks.some((t) => t.encounter_id === e.id && t.title === "Confirm medically fit for discharge") || !!(e.stay as Record<string, unknown> | undefined)?.discharge;
  const withPlan = encounters.filter((e) => inpatient(e) && planned(e));
  const others = encounters.filter((e) => inpatient(e) && !planned(e) && patient(e.patient_id));
  async function start() {
    setBusy(true); setErr(null);
    try { await post(`/api/encounters/${pick}/discharge-plan`, { answers: {} }); await reload(); setPick(""); }
    catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  }
  return (
    <>
      <PageHeader eyebrow="Inpatient" title="Discharges" info="Discharge" help="Each step unlocks after the one before. The bed is released last."
        actions={others.length > 0 && (
          <div className="flex items-center gap-2">
            <select value={pick} onChange={(e) => setPick(e.target.value)} aria-label="Patient" className="h-9 rounded-full border border-line bg-surface px-3 text-body">
              <option value="">Plan a discharge for…</option>
              {others.map((e) => <option key={e.id} value={e.id}>{patient(e.patient_id)!.full_name}{bed(e.bed_id) ? ` · ${bed(e.bed_id)!.label}` : ""}</option>)}
            </select>
            <Button variant="primary" icon="logout" disabled={!pick || busy} onClick={start}>Start</Button>
          </div>
        )} />
      {err && <div className="mb-4"><ErrorNote error={err} /></div>}
      {withPlan.length === 0 ? <Card><Empty icon="logout" title="No discharges planned">Pick a patient above to start one.</Empty></Card>
        : <div className="space-y-5">{withPlan.map((e) => <DischargePlan key={e.id} e={e} />)}</div>}
    </>
  );
}

/** Where the patient goes and how, follow-up, equipment and teaching: the ward's choices, each from a full list. */
function DischargeChoices({ e }: { e: Encounter }) {
  const { reload } = useHeal();
  const { data } = useApi<{ fields: StepField[] }>("/api/discharge/form");
  const saved = ((e.stay as Record<string, unknown> | undefined)?.discharge ?? {}) as Answers;
  const [answers, setAnswers] = useState<Answers>(saved);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  if (!data) return <Skeleton className="mt-5 h-12 rounded-[14px]" />;
  const lines = answerLines(data.fields, saved);
  async function save() {
    setBusy(true); setErr(null);
    try {
      const r = await post<{ did: string[] }>(`/api/encounters/${e.id}/discharge-plan`, { answers });
      await reload();
      toast(r.did.length ? `Saved. ${r.did.join(" · ")}` : "Saved", "ok", { icon: "bolt" });
    } catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  }
  return (
    <details className="mt-5 rounded-[14px] border border-line">
      <summary className="flex cursor-pointer items-center gap-2 px-3.5 py-3 text-body font-semibold">
        <Icon name="tune" size={18} className="text-primary" />Discharge details
        <span className="min-w-0 flex-1 truncate font-normal text-muted">{lines.length ? lines.slice(0, 3).map(([, v]) => v).join(" · ") : "Destination, transport, follow-up, equipment"}</span>
      </summary>
      <div className="border-t border-line p-3.5">
        <ChoiceForm fields={data.fields} answers={answers} onChange={setAnswers} />
        {err && <div className="mt-3"><ErrorNote error={err} /></div>}
        <div className="mt-4 flex items-center gap-2">
          <Button variant="primary" icon="check" disabled={busy} onClick={save}>{busy ? "Saving…" : "Save"}</Button>
          <p className="text-caption text-faint">The other teams are told automatically.</p>
        </div>
      </div>
    </details>
  );
}

function DischargePlan({ e }: { e: Encounter }) {
  const { tasks, patient, bed, role, persona, reload, go } = useHeal();
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<number | null>(null);
  const steps = tasks.filter((t) => t.encounter_id === e.id).sort((a, b) => a.id - b.id);
  const done = steps.filter((t) => t.status === "done").length;
  const pct = steps.length ? Math.round((done / steps.length) * 100) : 0;
  const p = patient(e.patient_id)!;
  const title = (id: number) => steps.find((t) => t.id === id)?.title.toLowerCase();

  const canAct = (t: Task) => t.status !== "blocked" && t.status !== "done" && (t.assigned_role === role || (!t.assigned_role && role === "ward_nurse"));
  async function move(t: Task) {
    setBusy(t.id); setErr(null);
    try {
      await patch(`/api/tasks/${t.id}`, { status: t.status === "pending" ? "in_progress" : "done", changed_by: persona.name, role });
      await reload();
    } catch (x) { setErr((x as Error).message); } finally { setBusy(null); }
  }

  return (
    <Card bodyClass="p-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <button onClick={() => go("patient", p.id)} className="flex items-center gap-3 text-left">
          <Avatar name={p.full_name} size={40} />
          <div>
            <p className="text-title font-semibold">{p.full_name} <span className="font-normal text-muted">{age(p.date_of_birth)}{p.sex}</span></p>
            <p className="text-caption text-muted">{bed(e.bed_id)?.label} · {e.chief_complaint} · admitted {duration(minutesSince(e.arrived_at))} ago</p>
          </div>
        </button>
        <div className="flex items-center gap-4">
          <AllergyChip allergies={p.allergies} status={p.allergy_status} />
          <div className="w-44">
            <div className="flex justify-between text-caption"><span className="text-muted">Readiness</span><span className="font-semibold tnum">{steps.length ? `${done}/${steps.length}` : "No steps yet"}</span></div>
            <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-well"><div className="h-full rounded-full bg-primary transition-all" style={{ width: `${pct}%` }} /></div>
          </div>
        </div>
      </div>

      <ol className="mt-6 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        {steps.map((t, i) => {
          const state = t.status;
          return (
            <li key={t.id} className={cx("flex flex-col rounded-xl border p-3.5",
              state === "done" ? "border-ok-line bg-ok-bg/50" : state === "blocked" ? "border-dashed border-line-strong bg-well" : "border-primary-line bg-surface")}>
              <div className="flex items-center justify-between">
                <span className={cx("grid h-6 w-6 place-items-center rounded-full text-caption font-bold",
                  state === "done" ? "bg-ok text-white" : state === "blocked" ? "bg-well text-faint" : "bg-primary text-on-primary")}>
                  {state === "done" ? <Icon name="check" size={14} /> : state === "blocked" ? <Icon name="lock" size={13} /> : i + 1}
                </span>
              </div>
              <p className={cx("mt-2.5 font-medium", state === "blocked" && "text-muted")}>{t.title}</p>
              <p className="mt-0.5 flex items-center gap-1 text-caption text-muted">
                <Icon name={t.assigned_agent ? "smart_toy" : "person"} size={14} />
                {t.assigned_role ? ROLE_LABEL[t.assigned_role] : (t.assigned_agent ? "Olive" : "")}
              </p>
              {state === "blocked" && <p className="mt-2 text-caption text-muted">After: {t.depends_on.map(title).join(", ")}</p>}
              <div className="mt-auto pt-3">
                {canAct(t) ? (
                  <Button size="sm" variant={state === "in_progress" ? "approve-soft" : "secondary"} icon={state === "in_progress" ? "check" : "play_arrow"} disabled={busy === t.id} onClick={() => move(t)} className="w-full">
                    {state === "in_progress" ? (t.assigned_agent ? "Confirm agent draft" : "Mark done") : "Start"}
                  </Button>
                ) : state === "done" ? (
                  <span className="text-caption font-medium text-ok">Done</span>
                ) : state !== "blocked" ? (
                  <span className="text-caption text-muted">Waiting for {t.assigned_role ? ROLE_LABEL[t.assigned_role] : "agent"}</span>
                ) : null}
              </div>
            </li>
          );
        })}
      </ol>
      <DischargeChoices e={e} />
      {err && <div className="mt-3"><ErrorNote error={err} /></div>}
    </Card>
  );
}

// ---------------------------------------------------------------- bed board (hospital capacity)
const TILE: Record<string, string> = {
  occupied: "bg-surface border-line text-ink",
  free: "bg-ok-bg border-ok-line text-ok",
  cleaning: "bg-t1-bg border-t1-line text-t1",
  reserved: "bg-sys-purple/10 border-sys-purple/40 text-sys-purple",
  blocked: "bg-well border-line text-faint",
};

export function BedBoard() {
  const { beds, patient, encounters, go, tasks } = useHeal();
  const [filter, setFilter] = useState<string>("all");
  const [sel, setSel] = useState<number | null>(null);
  const [ward, setWard] = useState<string | null>(null);
  const pulse = usePulse();
  const wards = [...new Set(beds.map((b) => b.ward))];
  const count = (s: string) => beds.filter((b) => b.status === s).length;
  const occ = Math.round((count("occupied") / Math.max(1, beds.length)) * 100);
  const cur = beds.find((b) => b.id === sel);
  const p = patient(cur?.patient_id);
  const enc = p ? encounters.find((e) => e.patient_id === p.id && e.status !== "discharged") : undefined;
  const jobs = enc ? tasks.filter((t) => t.encounter_id === enc.id && t.status !== "done") : [];

  return (
    <>
      <PageHeader eyebrow="Patient flow" title="Bed board" info="Bed board" help="Every bed, live. Pick one to see who is in it."
        actions={<Segmented value={filter} onChange={setFilter} options={[{ id: "all", label: "All" }, { id: "free", label: "Free" }, { id: "cleaning", label: "Cleaning" }, { id: "reserved", label: "Held" }, { id: "occupied", label: "Occupied" }, { id: "blocked", label: "Out of service" }]} />} />
      <div className="mb-5 grid items-start gap-4 @4xl/page:grid-golden">
        <section className="tint tint-fill rounded-card p-4 shadow-card animate-rise">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="flex items-center gap-1.5 text-title font-semibold">{ward ?? "Hospital map"}<Info label="About this map" below text="A drawing to find beds by, not a floor plan. Tap a ward to focus on it, or a bed to see who is in it. The list below holds the same beds." /></h2>
            <span className="flex items-center gap-1.5 text-caption font-semibold text-ink-2"><span className="h-2 w-2 rounded-full bg-sys-green" />Live{ward && <button onClick={() => setWard(null)} className="ml-2 font-semibold text-primary hover:underline">Show all</button>}</span>
          </div>
          <FloorMap ward={ward} onWard={setWard} bed={sel} onBed={(id) => setSel(sel === id ? null : id)} dim={(b) => filter !== "all" && b.status !== filter} />
          <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-caption text-ink-2">
            {BED_ORDER.map((x) => <li key={x} className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-[3px] ring-1 ring-ink/15" style={{ background: BED_LOOK[x].color }} />{BED_LOOK[x].label} <b className="tnum">{count(x)}</b></li>)}
          </ul>
        </section>
        <div className="space-y-4">
          {cur && (
            <div className="rounded-card bg-surface p-4 shadow-card animate-rise">
              <div className="flex items-center gap-2">
                <span className={cx("rounded-[8px] border px-2 py-1 font-mono text-body font-bold", TILE[cur.status])}>{cur.label}</span>
                <span className="min-w-0 flex-1 truncate text-body text-muted">{cur.ward} · {cur.bed_type}</span>
                <button aria-label="Close" onClick={() => setSel(null)} className="grid h-7 w-7 place-items-center rounded-full text-faint hover:bg-well"><Icon name="close" size={16} /></button>
              </div>
              <p className="mt-3 text-caption font-semibold uppercase tracking-[0.06em] text-faint">{cur.status === "occupied" ? "In this bed" : "Status"}</p>
              {p ? (
                <>
                  <p className="mt-1 text-title font-semibold">{p.full_name}</p>
                  <dl className="mt-2 grid grid-cols-[90px_1fr] gap-x-3 gap-y-1 text-body">
                    <dt className="text-muted">MRN</dt><dd>{p.mrn}</dd>
                    <dt className="text-muted">Age, sex</dt><dd>{age(p.date_of_birth)} {p.sex}</dd>
                    <dt className="text-muted">Reason</dt><dd>{enc?.chief_complaint ?? "–"}</dd>
                    {/* An empty list is "nobody asked", never "none". The words come from the one place that knows. */}
                    {/* The row already says "Allergies", so the answer does not repeat the word. */}
                    <dt className="text-muted">Allergies</dt><dd className={cx(allergyStatusOf(p) === "recorded" && "font-semibold text-critical")}>{allergyValue(p)}</dd>
                    <dt className="text-muted">Open jobs</dt><dd>{jobs.length ? jobs.map((j) => j.title).join("; ") : "None"}</dd>
                  </dl>
                  {cur.status === "reserved" && <p className="mt-2 rounded-[10px] bg-sys-purple/10 px-2.5 py-1.5 text-caption text-sys-purple">Held for {p.full_name}. Not in it yet.</p>}
                  <Button size="sm" variant="primary" icon="person" className="mt-3" onClick={() => go("patient", p.id)}>Open patient</Button>
                </>
              ) : (
                <p className="mt-1 text-body">{cur.status === "blocked" ? "Out of service" : cur.status === "free" ? "Free, ready for the next patient" : cur.status === "cleaning" ? "Being cleaned, ready once housekeeping finishes" : cur.status}</p>
              )}
              <BedActions key={cur.id} bed={cur} />
            </div>
          )}
          <Card title="Occupancy" info="Occupancy">
            <HalfGauge value={occ / 100} big={`${occ}%`} small={`${count("occupied")} of ${beds.length} beds`} tone={occ > 90 ? "critical" : occ > 80 ? "warn" : undefined} />
          </Card>
          {/* An open bed takes this place, so the panel stays about as tall as the map. */}
          {!cur && <Card title="Patient flow" help="People who arrived at and left the hospital, hour by hour.">
            {pulse ? <FlowLines a={pulse.arrivals} b={pulse.discharges} from={pulse.from} names={["Arrived", "Went home"]} /> : <Skeleton className="h-36" />}
          </Card>}
        </div>
      </div>
      <div>
        <div className="grid items-start gap-3 @4xl/page:grid-cols-2">
          {wards.filter((w) => !ward || w === ward).map((w) => {
            const list = beds.filter((b) => b.ward === w);
            const shown = list.filter((b) => filter === "all" || b.status === filter);
            if (!shown.length) return null;
            const free = list.filter((b) => b.status === "free").length;
            return (
              <section key={w} className="rounded-card bg-surface p-3 shadow-card">
                <h2 className="mb-2 flex items-baseline gap-2 px-1 text-body font-semibold">{w}<span className="font-normal text-muted">{free} of {list.length} free</span></h2>
                <div className="mb-2.5 px-1"><StackBar height={8} legend={false} label={w} parts={bedParts(list)} /></div>
                <div className="flex flex-wrap gap-1.5">
                  {shown.map((b) => {
                    const pt = patient(b.patient_id);
                    return (
                      <button key={b.id} onClick={() => setSel(sel === b.id ? null : b.id)} aria-pressed={sel === b.id}
                        title={`${b.label}: ${b.status}${pt ? `, ${pt.full_name}` : ""}`}
                        className={cx("fx-toggle flex h-9 items-center gap-1.5 rounded-[9px] border px-2 font-mono text-caption font-semibold transition-shadow", TILE[b.status],
                          sel === b.id && "ring-2 ring-primary ring-offset-1 ring-offset-surface")}>
                        {b.label}
                        {pt && <span className="grid h-5 w-5 place-items-center rounded-full bg-surface/70 font-sans text-caption text-ink-2">{pt.full_name.split(" ").map((x) => x[0]).slice(0, 2).join("")}</span>}
                      </button>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
      </div>
    </>
  );
}

/** What can be done with a bed, from the board itself: put any patient in it, hold it, move someone out, send it for
 *  cleaning, mark it clean, take it out of service or bring it back. Nothing here is decided for the person. */
function BedActions({ bed: b }: { bed: Bed }) {
  const { encounters, patient, reload, role, bed: bedOf } = useHeal();
  const [who, setWho] = useState<string>("");
  const [moveTo, setMoveTo] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const active = encounters.filter((e) => e.status !== "discharged" && patient(e.patient_id));
  const enc = b.patient_id ? active.find((e) => e.patient_id === b.patient_id) : undefined;
  const housekeeping = role === "housekeeping";
  async function run(fn: () => Promise<unknown>) {
    setBusy(true); setErr(null);
    try { await fn(); await reload(); setWho(""); setMoveTo(null); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }
  const setStatus = (status: string) => run(() => patch(`/api/beds/${b.id}`, { status }));
  const place = (encId: string, hold: boolean) => run(() => patch(`/api/encounters/${encId}/stay`, hold ? { reserve_bed_id: b.id } : { bed_id: b.id }));
  const sel = "h-9 w-full rounded-[10px] border border-line bg-well px-2.5 text-body outline-none focus:border-primary";
  return (
    <div className="mt-4 space-y-3 border-t border-line pt-3">
      {(b.status === "free" || b.status === "cleaning") && !housekeeping && (
        <div className="space-y-2">
          <select value={who} onChange={(e) => setWho(e.target.value)} aria-label="Patient" className={sel}>
            <option value="">Choose a patient…</option>
            {active.map((e) => {
              const now = bedOf(e.bed_id);
              return <option key={e.id} value={e.id}>{patient(e.patient_id)!.full_name} · {now ? `in ${now.label}` : "no bed yet"}</option>;
            })}
          </select>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="primary" icon="login" disabled={!who || busy} onClick={() => place(who, false)}>Put in this bed</Button>
            <Button size="sm" icon="event_seat" disabled={!who || busy} onClick={() => place(who, true)}>Hold for them</Button>
          </div>
        </div>
      )}
      {b.status === "reserved" && enc && !housekeeping && (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="primary" icon="login" disabled={busy} onClick={() => place(String(enc.id), false)}>Move them in now</Button>
          <Button size="sm" icon="close" disabled={busy} onClick={() => setStatus("free")}>Release the hold</Button>
        </div>
      )}
      {b.status === "occupied" && enc && !housekeeping && (
        <details className="rounded-[12px] border border-line p-2.5">
          <summary className="cursor-pointer text-body font-semibold">Move this patient to another bed</summary>
          <div className="mt-2 space-y-2">
            <BedPicker value={moveTo} onChange={setMoveTo} patientId={enc.patient_id} label="Move to" />
            <Button size="sm" variant="primary" icon="move_down" disabled={!moveTo || busy} onClick={() => run(() => patch(`/api/encounters/${enc.id}/stay`, { bed_id: moveTo }))}>Move</Button>
          </div>
        </details>
      )}
      <div className="flex flex-wrap gap-2">
        {b.status === "cleaning" && <Button size="sm" variant="approve-soft" icon="check" disabled={busy} onClick={() => setStatus("free")}>Mark clean</Button>}
        {b.status === "free" && !housekeeping && <Button size="sm" icon="mop" disabled={busy} onClick={() => setStatus("cleaning")}>Send for cleaning</Button>}
        {(b.status === "free" || b.status === "cleaning") && !housekeeping && <Button size="sm" variant="ghost" icon="block" disabled={busy} onClick={() => setStatus("blocked")}>Take out of service</Button>}
        {b.status === "blocked" && !housekeeping && <>
          <Button size="sm" variant="approve-soft" icon="check" disabled={busy} onClick={() => setStatus("free")}>Back in service</Button>
          <Button size="sm" icon="mop" disabled={busy} onClick={() => setStatus("cleaning")}>Clean first</Button>
        </>}
      </div>
      {err && <ErrorNote error={err} />}
    </div>
  );
}
