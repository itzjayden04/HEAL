"use client";
// Patient profile: the one place to work with a patient. Pick someone on the left (list | profile, golden split);
// the profile shows only what this work type needs. A doctor sees everything clinical; reception and billing see
// front-desk details, room and services; a porter sees where the patient is and how to move them; the kitchen
// sees the diet and allergies. Every choice here (bed, room class, meals, special care, next of kin, payer) is the
// person's own pick from full lists, saved with what follows it (kitchen, housekeeping, infection control told).
import { Fragment, useEffect, useMemo, useState } from "react";
import { patch } from "@/lib/api";
import { age, ago, duration, minutesSince } from "@/lib/format";
import { DEPARTMENT_LABEL, ROLE_LABEL } from "@/lib/roles";
import { useHeal } from "@/lib/store";
import { useApi } from "@/lib/useApi";
import type { Encounter, Patient, StayForms, Task } from "@/lib/types";
import { ApprovalCard } from "../clinical";
import { PrescribeSafely, SafetyStrip, VitalChips } from "../genes";
import { answerLines, BedPicker, bedStatus, ChoiceForm } from "../stay";
import { Avatar, Button, Card, cx, Empty, ErrorNote, Icon, Info, Pill, SearchInput, Segmented, Skeleton, StatusPill, Tabs, TriagePill } from "../ui";
import { CaseFolder } from "./folder";
import { RequestImaging } from "./patient";
import { PatientTimeline, PrecisionPanel } from "./precision";
import type { Answers } from "./steps";

type Section = "summary" | "stay" | "care" | "clinical" | "documents" | "timeline" | "details";
const LABEL: Record<Section, string> = {
  summary: "Summary", stay: "Room and services", care: "Tasks", clinical: "Clinical", documents: "Documents",
  timeline: "Timeline", details: "Front-desk details",
};

/** What each kind of work needs to see about a patient. Anything not listed stays hidden for that work type. */
function lensFor(role: string, group: string | undefined): Section[] {
  if (role === "porter") return ["summary", "care"];
  if (role === "food_services") return ["summary", "stay"];
  if (role === "billing") return ["summary", "stay", "details", "timeline"];
  if (role === "records_coder") return ["summary", "details", "documents", "timeline"];
  if (role === "reception" || role === "bed_manager") return ["summary", "stay", "care", "details", "timeline"];
  if (role === "social_worker") return ["summary", "stay", "care", "details", "documents", "timeline"];
  if (role === "admin") return ["summary", "stay", "care", "clinical", "documents", "timeline", "details"];
  if (group === "Doctors" || group === "Nursing" || group === "Diagnostics" || group === "Pharmacy and allied health")
    return ["summary", "clinical", "stay", "care", "documents", "timeline", "details"];
  return ["summary", "stay", "care", "timeline"];
}
const SEES_CLINICAL = (lens: Section[]) => lens.includes("clinical");

export function PatientProfile() {
  const { patients, encounters, param, go, bed, role, manifest } = useHeal();
  const [q, setQ] = useState("");
  const [scope, setScope] = useState<"in" | "all">("in");
  const id = param && /^\d+$/.test(param) ? Number(param) : null;
  const active = (p: Patient) => encounters.find((e) => e.patient_id === p.id && e.status !== "discharged");
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const list = patients
    .filter((p) => (scope === "all" || active(p)) && words.every((w) => `${p.full_name} ${p.mrn} ${active(p)?.chief_complaint ?? ""}`.toLowerCase().includes(w)))
    .sort((a, b) => Number(!!active(b)) - Number(!!active(a)) || a.full_name.localeCompare(b.full_name));
  const current = patients.find((p) => p.id === id);
  const lens = lensFor(role, manifest?.manifest.group);

  return (
    <div className="grid items-start gap-5 @4xl/page:grid-golden-list">
      <aside className={cx("min-w-0 space-y-3 @4xl/page:sticky @4xl/page:top-2", current && "hidden @4xl/page:block")}>
        <div>
          <p className="flex items-center gap-1 text-[12px] font-semibold uppercase tracking-[0.06em] text-primary">Patient profile<Info term="Patient profile" /></p>
          <h1 className="text-heading font-bold tracking-[-0.02em]">Patients</h1>
        </div>
        <SearchInput value={q} onChange={setQ} placeholder="Name, MRN or reason" />
        <Segmented value={scope} onChange={setScope} options={[
          { id: "in", label: "In hospital", count: patients.filter(active).length }, { id: "all", label: "Everyone", count: patients.length }]} />
        <ul className="space-y-1">
          {list.map((p) => {
            const e = active(p);
            const b = bed(e?.bed_id);
            return (
              <li key={p.id}>
                <button onClick={() => go("patients", p.id)} aria-current={p.id === id || undefined}
                  className={cx("fx-nav flex w-full items-center gap-3 rounded-[12px] px-2.5 py-2 text-left", p.id === id ? "bg-surface shadow-card ring-2 ring-primary/30" : "hover:bg-well")}>
                  <Avatar name={p.full_name} size={34} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13.5px] font-semibold">{p.full_name}</span>
                    <span className="block truncate text-[11.5px] text-muted">
                      {[p.mrn, e ? (b ? `${b.ward} ${b.label}` : DEPARTMENT_LABEL[e.department] ?? e.department) : "Not in hospital"].join(" · ")}
                    </span>
                  </span>
                  {e && SEES_CLINICAL(lens) && <TriagePill level={e.triage_level} />}
                </button>
              </li>
            );
          })}
          {!list.length && <p className="px-2 py-6 text-center text-[13px] text-muted">{q ? "Nobody matches." : "No patients in hospital."}</p>}
        </ul>
      </aside>
      <section className={cx("min-w-0", !current && "hidden @4xl/page:block")}>
        {current ? <Profile key={current.id} p={current} enc={active(current)} lens={lens} />
          : id ? <Empty icon="person_off" title="Patient not found" />
          : (
            <div className="grid h-64 place-items-center rounded-card border border-dashed border-line-strong text-center text-[13px] text-muted">
              <div className="px-6"><Icon name="id_card" size={30} className="text-faint" /><p className="mt-1">Pick a patient to open their profile</p></div>
            </div>
          )}
      </section>
    </div>
  );
}

function Profile({ p, enc, lens }: { p: Patient; enc?: Encounter; lens: Section[] }) {
  const { bed, tasks, approvals, go } = useHeal();
  const { data: forms } = useApi<StayForms>("/api/stay/forms");
  const [tab, setTab] = useState<Section>("summary");
  const b = bed(enc?.bed_id);
  const held = bed((enc?.stay?.reserved_bed_id as number | undefined) ?? null);
  const work = tasks.filter((t) => enc && t.encounter_id === enc.id);
  const open = work.filter((t) => t.status !== "done");
  const suggestions = approvals.filter((a) => a.patient_id === p.id).sort((a, b2) => +new Date(b2.created_at) - +new Date(a.created_at));
  const waiting = suggestions.filter((a) => a.status === "pending");
  const decided = suggestions.filter((a) => a.status !== "pending");
  const [past, setPast] = useState(false);
  const stay = (enc?.stay ?? {}) as Record<string, unknown>;
  const clinical = SEES_CLINICAL(lens);

  return (
    <div className="space-y-4">
      <button onClick={() => go("patients")} className="flex items-center gap-1 text-[12px] font-medium text-muted hover:text-ink @4xl/page:hidden">
        <Icon name="arrow_back" size={15} />All patients
      </button>
      <div className="rounded-card bg-surface p-4 shadow-card animate-rise">
        <div className="flex flex-wrap items-center gap-3">
          <Avatar name={p.full_name} size={48} />
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-[20px] font-bold tracking-[-0.02em]">{p.full_name}</h2>
            <p className="text-[12.5px] text-muted">{p.mrn} · {age(p.date_of_birth)} · {p.sex === "F" ? "Female" : p.sex === "M" ? "Male" : "Other"}</p>
          </div>
          {enc && clinical && <TriagePill level={enc.triage_level} withLabel />}
        </div>
        <div className="mt-3 flex flex-wrap gap-1.5">
          <Pill icon="location_on">{enc ? (b ? `${b.ward} ${b.label}` : DEPARTMENT_LABEL[enc.department] ?? enc.department) : "Not in hospital"}</Pill>
          {enc && <Pill icon="login">{enc.encounter_type} · {duration(minutesSince(enc.arrived_at))}</Pill>}
          {typeof stay.room_class === "string" && <Pill icon="king_bed">{stay.room_class}</Pill>}
          {held && <Pill icon="event_seat">Bed held: {held.ward} {held.label}</Pill>}
          {!clinical && <Pill tone={p.allergies.length ? "critical" : "neutral"} icon="warning">{p.allergies.length ? `Allergies: ${p.allergies.join(", ")}` : "No known allergies"}</Pill>}
        </div>
        {/* What must never be missed, on every tab: allergies, kidneys, age and genes, then the latest vitals. */}
        {clinical && (
          <div className="mt-3 space-y-2.5 rounded-[14px] bg-canvas px-3 py-2.5">
            <SafetyStrip p={p} />
            {enc && <VitalChips vitals={enc.vitals} />}
          </div>
        )}
      </div>

      <Tabs value={tab} onChange={setTab} tabs={lens.map((s) => ({ id: s, label: LABEL[s], count: s === "care" ? open.length || undefined : undefined }))} />

      <div key={tab} className="animate-rise">
        {tab === "summary" && (
          <div className="grid gap-3 sm:grid-cols-2">
            <SummaryCard icon="bed" title="Where" onOpen={lens.includes("stay") ? () => setTab("stay") : undefined}
              lines={[b ? `${b.ward} ${b.label} (${b.bed_type})` : enc ? DEPARTMENT_LABEL[enc.department] ?? enc.department : "Not in hospital",
                held ? `Bed held for later: ${held.ward} ${held.label}` : ""]} />
            <SummaryCard icon="restaurant" title="Meals" onOpen={lens.includes("stay") ? () => setTab("stay") : undefined}
              lines={[String(stay.diet ?? "Diet not set"), ((stay.meal_needs as string[] | undefined) ?? []).join(", ")]} />
            <SummaryCard icon="health_and_safety" title="Special care" onOpen={lens.includes("stay") ? () => setTab("stay") : undefined}
              lines={[((stay.special_care as string[] | undefined) ?? []).join(", ") || "None set"]} />
            {lens.includes("care") && <SummaryCard icon="checklist" title="Tasks" onOpen={() => setTab("care")}
              lines={[open.length ? `${open.length} open` : "Nothing open", open[0]?.title ?? ""]} />}
            {clinical && enc && <SummaryCard icon="monitor_heart" title="Reason and vitals" onOpen={() => setTab("clinical")}
              lines={[enc.chief_complaint ?? "–", Object.keys(enc.vitals).length ? `HR ${enc.vitals.hr ?? "–"} · BP ${enc.vitals.sbp ?? "–"}/${enc.vitals.dbp ?? "–"} · SpO2 ${enc.vitals.spo2 ?? "–"}%` : "No vitals yet"]} />}
            {clinical && <SummaryCard icon="front_hand" title="Waiting for sign-off" onOpen={() => setTab("clinical")}
              lines={[waiting.length ? `${waiting.length} suggestion${waiting.length === 1 ? "" : "s"} pending` : "Nothing waiting"]} />}
            {lens.includes("details") && <SummaryCard icon="badge" title="Front-desk details" onOpen={() => setTab("details")}
              lines={[String(p.profile?.payer ?? "Payer not set"), p.profile?.next_of_kin ? `Next of kin: ${p.profile.next_of_kin}` : ""]} />}
          </div>
        )}
        {tab === "stay" && (enc ? <StayTab p={p} enc={enc} forms={forms} /> : <Card><p className="text-muted">Not in hospital, so there is no stay to set.</p></Card>)}
        {tab === "care" && <CareTab work={work} />}
        {tab === "clinical" && (
          <div className="space-y-4">
            {waiting.length > 0 && (
              <section>
                <h3 className="mb-2 flex items-center gap-2 text-title font-semibold">
                  Waiting for sign-off <span className="grid h-5 min-w-5 place-items-center rounded-full bg-t2-edge px-1.5 text-[11px] font-bold text-white tnum">{waiting.length}</span>
                </h3>
                <div className="space-y-3">{waiting.map((a) => <ApprovalCard key={a.id} a={a} />)}</div>
              </section>
            )}
            <PrescribeSafely p={p} enc={enc} />
            <PrecisionPanel key={JSON.stringify(p.pgx ?? [])} patientId={p.id} />
            {enc && <RequestImaging encounterId={enc.id} />}
            {decided.length > 0 && (
              <section>
                <button onClick={() => setPast(!past)} aria-expanded={past} className="mb-2 flex items-center gap-1.5 text-title font-semibold hover:text-primary">
                  Earlier suggestions <span className="text-[13px] font-medium text-muted tnum">{decided.length}</span>
                  <Icon name={past ? "expand_less" : "expand_more"} size={20} className="text-muted" />
                </button>
                {past && <div className="space-y-3">{decided.map((a) => <ApprovalCard key={a.id} a={a} compact />)}</div>}
              </section>
            )}
          </div>
        )}
        {tab === "documents" && (enc ? <CaseFolder encounterId={enc.id} /> : <Card><p className="text-muted">No visit, so no documents.</p></Card>)}
        {tab === "timeline" && <PatientTimeline patientId={p.id} version={`${suggestions.map((a) => a.status).join("")}-${work.map((t) => t.status).join("")}-${JSON.stringify(stay)}`} />}
        {tab === "details" && <DetailsTab p={p} forms={forms} />}
      </div>
    </div>
  );
}

function SummaryCard({ icon, title, lines, onOpen }: { icon: string; title: string; lines: string[]; onOpen?: () => void }) {
  const body = (
    <>
      <span className="flex items-center gap-2 text-[12px] font-semibold uppercase tracking-[0.06em] text-faint"><Icon name={icon} size={16} />{title}</span>
      {lines.filter(Boolean).map((l, i) => <span key={i} className={cx("mt-1 block truncate", i === 0 ? "text-[14px] font-medium text-ink" : "text-[12.5px] text-muted")}>{l}</span>)}
    </>
  );
  return onOpen
    ? <button onClick={onOpen} className="fx-soft block rounded-card bg-surface p-3.5 text-left shadow-card hover:bg-elevated">{body}</button>
    : <div className="rounded-card bg-surface p-3.5 shadow-card">{body}</div>;
}

function CareTab({ work }: { work: Task[] }) {
  const { go } = useHeal();
  if (!work.length) return <Card><p className="text-muted">No tasks for this visit.</p></Card>;
  return (
    <ul className="space-y-1.5">
      {work.map((t) => (
        <li key={t.id}>
          <button onClick={() => go("tasks", t.id)} className="fx-soft flex w-full items-center gap-3 rounded-[14px] bg-surface px-3.5 py-2.5 text-left shadow-card hover:bg-elevated">
            <Icon name={t.status === "done" ? "check_circle" : t.status === "blocked" ? "lock" : t.status === "in_progress" ? "play_circle" : "radio_button_unchecked"}
              size={20} fill={t.status === "done"} className={t.status === "done" ? "text-ok" : "text-faint"} />
            <span className="min-w-0 flex-1">
              <span className={cx("block truncate text-[13.5px]", t.status === "done" && "text-muted line-through")}>{t.title}</span>
              <span className="block truncate text-[11.5px] text-muted">{t.assigned_role ? ROLE_LABEL[t.assigned_role] : "Olive"}{t.created_at ? ` · ${ago(t.created_at)}` : ""}</span>
            </span>
            <StatusPill status={t.status} />
          </button>
        </li>
      ))}
    </ul>
  );
}

function StayTab({ p, enc, forms }: { p: Patient; enc: Encounter; forms?: StayForms | null }) {
  const { reload, bed } = useHeal();
  const can = !!forms?.can_edit_stay;
  const [answers, setAnswers] = useState<Answers>(() => ({ ...(enc.stay ?? {}) }) as Answers);
  const [move, setMove] = useState<number | null>(null);
  const [hold, setHold] = useState<number | null>((enc.stay?.reserved_bed_id as number | undefined) ?? null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { setHold((enc.stay?.reserved_bed_id as number | undefined) ?? null); }, [enc.stay?.reserved_bed_id]);
  if (!forms) return <Skeleton className="h-64 rounded-card" />;
  const b = bed(enc.bed_id);
  const heldBefore = (enc.stay?.reserved_bed_id as number | undefined) ?? null;

  async function save(body: Record<string, unknown>) {
    setBusy(true); setErr(null);
    try { await patch(`/api/encounters/${enc.id}/stay`, body); await reload(); setMove(null); }
    catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }
  if (!can) {
    const lines = answerLines(forms.stay, enc.stay as Record<string, unknown>);
    return (
      <Card title="Room and services" icon="room_service" subtitle="Set by the ward and front desk">
        <dl className="grid grid-cols-[140px_1fr] gap-x-3 gap-y-1.5 text-[13px]">
          <dt className="text-muted">Bed</dt><dd>{b ? `${b.ward} ${b.label}` : "No bed"}</dd>
          {lines.map(([k, v]) => <Fragment key={k}><dt className="text-muted">{k}</dt><dd>{v}</dd></Fragment>)}
        </dl>
      </Card>
    );
  }
  return (
    <div className="space-y-4">
      <Card title="Bed" icon="bed" subtitle={b ? `Now in ${b.ward} ${b.label} (${bedStatus(b.status).label.toLowerCase()})` : "No bed yet"}>
        <div className="space-y-4">
          <BedPicker value={move} onChange={setMove} patientId={p.id} label="Move to" />
          <Button variant="primary" icon="move_down" disabled={!move || move === enc.bed_id || busy} onClick={() => save({ bed_id: move })}>
            Move patient here
          </Button>
          <div className="border-t border-line pt-4">
            <BedPicker value={hold} onChange={setHold} patientId={p.id} label="Hold a bed for later" />
            <div className="mt-2 flex flex-wrap gap-2">
              <Button icon="event_seat" disabled={!hold || hold === heldBefore || busy} onClick={() => save({ reserve_bed_id: hold })}>Hold this bed</Button>
              {heldBefore && <Button variant="ghost" icon="close" disabled={busy} onClick={() => save({ release_reserved: true })}>Release the held bed</Button>}
            </div>
          </div>
        </div>
      </Card>
      <Card title="Room, meals and care" icon="room_service" subtitle="Changes reach the kitchen, housekeeping and infection control by themselves">
        <ChoiceForm fields={forms.stay} answers={answers} onChange={setAnswers} />
        <div className="mt-5 flex items-center gap-2">
          <Button variant="primary" icon="check" disabled={busy} onClick={() => save({ answers })}>{busy ? "Saving…" : "Save"}</Button>
          <Button variant="ghost" disabled={busy} onClick={() => setAnswers({ ...(enc.stay ?? {}) } as Answers)}>Undo changes</Button>
        </div>
      </Card>
      {err && <ErrorNote error={err} />}
    </div>
  );
}

function DetailsTab({ p, forms }: { p: Patient; forms?: StayForms | null }) {
  const { reload } = useHeal();
  const start = useMemo(() => ({ phone: p.phone ?? undefined, ...(p.profile ?? {}) }) as Answers, [p]);
  const [answers, setAnswers] = useState<Answers>(start);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  if (!forms) return <Skeleton className="h-64 rounded-card" />;
  if (!forms.can_edit_profile) {
    const lines = answerLines(forms.profile, start as Record<string, unknown>);
    return (
      <Card title="Front-desk details" icon="badge" subtitle="Kept by reception, nursing and records">
        {lines.length ? <dl className="grid grid-cols-[160px_1fr] gap-x-3 gap-y-1.5 text-[13px]">
          {lines.map(([k, v]) => <Fragment key={k}><dt className="text-muted">{k}</dt><dd>{v}</dd></Fragment>)}
        </dl> : <p className="text-muted">Nothing recorded yet.</p>}
      </Card>
    );
  }
  async function save() {
    setBusy(true); setErr(null);
    try { await patch(`/api/patients/${p.id}/profile`, { answers }); await reload(); }
    catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }
  return (
    <Card title="Front-desk details" icon="badge" subtitle="Identity, next of kin, payer and language">
      <ChoiceForm fields={forms.profile} answers={answers} onChange={setAnswers} />
      {err && <div className="mt-3"><ErrorNote error={err} /></div>}
      <div className="mt-5 flex gap-2">
        <Button variant="primary" icon="check" disabled={busy} onClick={save}>{busy ? "Saving…" : "Save"}</Button>
        <Button variant="ghost" disabled={busy} onClick={() => setAnswers(start)}>Undo changes</Button>
      </div>
    </Card>
  );
}

