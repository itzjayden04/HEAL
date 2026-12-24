"use client";
// Patient profile: the one place to work with a patient. Pick someone on the left (list | profile, golden split);
// the profile shows only what this work type needs. A doctor sees everything clinical; reception and billing see
// front-desk details, room and services; a porter sees where the patient is and how to move them; the kitchen
// sees the diet and allergies. Every choice here (bed, room class, meals, special care, next of kin, payer) is the
// person's own pick from full lists, saved with what follows it (kitchen, housekeeping, infection control told).
import { Insight } from "../insight";
import { useVitalHistory } from "./doctor-home";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { patch } from "@/lib/api";
import { age, ago, duration, minutesSince } from "@/lib/format";
import { DEPARTMENT_LABEL, ROLE_LABEL } from "@/lib/roles";
import { useHeal } from "@/lib/store";
import { useApi } from "@/lib/useApi";
import type { Encounter, GeneFinding, Patient, StayForms, Task } from "@/lib/types";
import { ApprovalCard } from "../clinical";
import {
  allergyStatusOf, AllergyTag, geneFindingFor, genesFor, hash, PrescribeSafely, SafetyStrip, takeOpenOnClinical,
  useGeneAlerts, VitalChips,
} from "../genes";
import { answerLines, BedPicker, bedStatus, ChoiceForm } from "../stay";
import { Avatar, Button, Card, cx, Empty, ErrorNote, Icon, Info, Pill, SearchInput, Segmented, Skeleton, StatusPill, Tabs, TriagePill } from "../ui";
import { CaseFolder } from "./folder";
import { RequestImaging } from "./patient";
import { PatientTimeline, PrecisionPanel } from "./precision";
import type { Answers } from "./steps";
import { waitingForPharmacy } from "@/lib/dose";

type Section = "summary" | "stay" | "care" | "clinical" | "documents" | "timeline" | "details";
const LABEL: Record<Section, string> = {
  summary: "Overview", stay: "Room and services", care: "Tasks", clinical: "Clinical", documents: "Documents",
  timeline: "Timeline", details: "Front-desk details",
};

/** What each kind of work needs to see about a patient. Anything not listed stays hidden for that work type.
 *  Anyone who treats the patient opens on Overview: the body, the readings and the medicines as pictures. Allergies,
 *  kidneys and genes stay in the header above every tab, and Prescribe is one tap from the picture. */
function lensFor(role: string, group: string | undefined): Section[] {
  if (role === "porter") return ["summary", "care"];
  if (role === "food_services") return ["summary", "stay"];
  if (role === "billing") return ["summary", "stay", "details", "timeline"];
  if (role === "records_coder") return ["summary", "details", "documents", "timeline"];
  if (role === "reception" || role === "bed_manager") return ["summary", "stay", "care", "details", "timeline"];
  if (role === "social_worker") return ["summary", "stay", "care", "details", "documents", "timeline"];
  if (role === "admin") return ["summary", "clinical", "stay", "care", "documents", "timeline", "details"];
  if (group === "Doctors" || group === "Nursing" || group === "Diagnostics" || group === "Pharmacy and allied health")
    return ["summary", "clinical", "care", "stay", "documents", "timeline", "details"];
  return ["summary", "stay", "care", "timeline"];
}
const SEES_CLINICAL = (lens: Section[]) => lens.includes("clinical");

/** At most this many tabs on the row. Seven ran past the edge at 1360px and clipped the last one mid-word, with
 *  nothing to say more existed. */
const MAX_TABS = 5;

/** The tabs on the row and the tabs behind "More". The open tab is always on the row, so the row never hides
 *  where the reader is standing. */
function splitTabs(lens: Section[], open: Section): { shown: Section[]; rest: Section[] } {
  if (lens.length <= MAX_TABS) return { shown: lens, rest: [] };
  const shown = lens.slice(0, MAX_TABS);
  const rest = lens.slice(MAX_TABS);
  const i = rest.indexOf(open);
  if (i >= 0) { const moved = shown[MAX_TABS - 1]; shown[MAX_TABS - 1] = open; rest[i] = moved; }
  return { shown, rest };
}

/** A task naming a medicine this patient's genes or allergies block. Task titles are written by people, so the
 *  match is on the drug name inside the title: a title we cannot read is left unmarked rather than marked safe,
 *  and the order itself is still checked on the server before anything is given. */
export type Blocker = { blocked: boolean; word: string; rule: string; link: string };
export function blockerFor(t: Task, genes: GeneFinding[], p: Patient): Blocker | null {
  const g = geneFindingFor(genes, t.title);
  if (g) {
    const blocked = g.severity === "block";
    return {
      blocked,
      word: blocked
        ? (t.status === "done" ? "Blocked medicine, marked done" : "Blocked — do not give")
        : "Gene caution — check before giving",
      rule: `${g.gene} · ${blocked ? "avoid" : "care with"} ${g.drugs.join(", ")}`,
      link: "See the gene check",
    };
  }
  // Only a recorded allergy blocks. "Nobody asked" is not a clearance, but it is not a block either.
  if (allergyStatusOf(p) === "recorded") {
    const title = t.title.toLowerCase();
    const hit = p.allergies.find((a) =>
      a.toLowerCase().split(/[^a-z]+/).some((w) => w.length >= 4 && title.includes(w)));
    if (hit) {
      return {
        blocked: true,
        word: t.status === "done" ? "Blocked medicine, marked done" : "Blocked — do not give",
        rule: `Allergy on record · ${hit}`,
        link: "See the allergy check",
      };
    }
  }
  return null;
}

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
    <div className={cx("grid items-start gap-5", current ? "@4xl/page:grid-cols-[15rem_minmax(0,1fr)]" : "@4xl/page:grid-golden-list")}>
      <aside className={cx("min-w-0 space-y-3 @4xl/page:sticky @4xl/page:top-2", current && "hidden @4xl/page:block")}>
        <div>
          <p className="flex items-center gap-1 text-caption font-semibold uppercase tracking-[0.06em] text-primary">Patient profile<Info term="Patient profile" /></p>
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
                    <span className="block truncate text-body font-semibold">{p.full_name}</span>
                    <span className="block truncate text-caption text-muted">
                      {[p.mrn, e ? (b ? `${b.ward} ${b.label}` : DEPARTMENT_LABEL[e.department] ?? e.department) : "Not in hospital"].join(" · ")}
                    </span>
                  </span>
                  {e && SEES_CLINICAL(lens) && <TriagePill level={e.triage_level} />}
                </button>
              </li>
            );
          })}
          {!list.length && <p className="px-2 py-6 text-center text-body text-muted">{q ? "Nobody matches." : "No patients in hospital."}</p>}
        </ul>
      </aside>
      <section className={cx("min-w-0", !current && "hidden @4xl/page:block")}>
        {current ? <Profile key={current.id} p={current} enc={active(current)} lens={lens} />
          : id ? <Empty icon="person_off" title="Patient not found" />
          : (
            <div className="grid h-64 place-items-center rounded-card border border-dashed border-line-strong text-center text-body text-muted">
              <div className="px-6"><Icon name="id_card" size={30} className="text-faint" /><p className="mt-1">Pick a patient to open their profile</p></div>
            </div>
          )}
      </section>
    </div>
  );
}

function Profile({ p, enc, lens }: { p: Patient; enc?: Encounter; lens: Section[] }) {
  const { bed, tasks, approvals, go, manifest } = useHeal();
  const { data: forms } = useApi<StayForms>("/api/stay/forms");
  // A gene alert or a Prescribe button that asked for this patient lands on Clinical, where the checks are.
  const [tab, setTab] = useState<Section>(() => {
    return takeOpenOnClinical(p.id) && lens.includes("clinical") ? "clinical" : "summary";
  });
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
  const genes = genesFor(useGeneAlerts(), p.id);
  // A red SAFETY banner and a neutral grey "Give carbamazepine" tile sat in one viewport, unmarked. A task that
  // names a blocked medicine now carries the banner's verdict wherever the task is drawn.
  const flagged = work.map((t) => ({ t, b: blockerFor(t, genes, p) })).filter((x): x is { t: Task; b: Blocker } => !!x.b);
  const openFlagged = flagged.filter((x) => x.t.status !== "done");
  const worstTask = openFlagged.find((x) => x.b.blocked) ?? openFlagged[0] ?? flagged.find((x) => x.b.blocked);

  const diet = typeof stay.diet === "string" ? stay.diet : "";
  const mealNeeds = (stay.meal_needs as string[] | undefined) ?? [];
  const specialCare = (stay.special_care as string[] | undefined) ?? [];
  const hasVitals = !!enc && Object.keys(enc.vitals).length > 0;
  const payer = typeof p.profile?.payer === "string" ? p.profile.payer : "";
  const nextOfKin = p.profile?.next_of_kin ?? "";
  const nav = manifest?.manifest.nav ?? [];

  // Seven tiles of "not set" is a screen built from the data model, not from the question the reader arrived with.
  // What is missing is one row of actions, and only the actions that lead somewhere this person can actually go.
  const todo: { label: string; icon: string; run: () => void }[] = [];
  if (clinical && enc && !hasVitals && enc.department === "ed" && nav.some((n) => n.id === "triage")) {
    todo.push({ label: "Record vitals", icon: "monitor_heart", run: () => go("triage", enc.id) });
  }
  if (enc && lens.includes("stay") && forms?.can_edit_stay && (!diet || !specialCare.length)) {
    todo.push({ label: !diet ? "Set diet and care" : "Set special care", icon: "restaurant", run: () => setTab("stay") });
  }
  if (lens.includes("details") && forms?.can_edit_profile && !payer) {
    todo.push({ label: "Add front-desk details", icon: "badge", run: () => setTab("details") });
  }
  const { shown: tabsShown, rest: tabsRest } = splitTabs(lens, tab);
  const history = useVitalHistory(clinical ? enc : undefined);

  return (
    <div className="space-y-4">
      <button onClick={() => go("patients")} className="flex items-center gap-1 text-caption font-medium text-muted hover:text-ink @4xl/page:hidden">
        <Icon name="arrow_back" size={15} />All patients
      </button>
      <div className="tint tint-fill rounded-card p-4 shadow-card animate-rise">
        <div className="flex flex-wrap items-center gap-3">
          <Avatar name={p.full_name} size={48} />
          <div className="min-w-0 flex-1">
            <h2 className="text-heading font-bold tracking-[-0.02em]">{p.full_name}</h2>
            <p className="text-body text-muted">{p.mrn} · {age(p.date_of_birth)} · {p.sex === "F" ? "Female" : p.sex === "M" ? "Male" : "Other"}</p>
          </div>
          {enc && clinical && <TriagePill level={enc.triage_level} withLabel />}
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          <Pill icon="location_on">{enc ? (b ? `${b.ward} ${b.label}` : DEPARTMENT_LABEL[enc.department] ?? enc.department) : "Not in hospital"}</Pill>
          {enc && <Pill icon="login">{enc.encounter_type} · {duration(minutesSince(enc.arrived_at))}</Pill>}
          {typeof stay.room_class === "string" && <Pill icon="king_bed">{stay.room_class}</Pill>}
          {held && <Pill icon="event_seat">Bed held: {held.ward} {held.label}</Pill>}
          {/* Kitchen, porters and the front desk still need the allergies in full, and the truth when nobody asked. */}
          {!clinical && <AllergyTag p={p} />}
          <span className="ml-auto flex gap-1.5">{manifest?.manifest.nav.some((n) => n.id === "appointments") && <Button size="sm" icon="calendar_add_on" onClick={() => go("appointments", `new-${p.id}`)}>Appointment</Button>}<Button size="sm" icon="forum" onClick={() => go("notifications", `about-${p.id}`)}>Message</Button></span>
        </div>
        {/* What must never be missed, on every tab: allergies, kidneys, age and genes, then the latest vitals. */}
        {clinical && (
          <div className="mt-3 space-y-2.5 rounded-[14px] paper bg-surface px-3 py-2.5">
            <SafetyStrip p={p} />
            {/* On Overview the readings are graphs just below, so they are not said twice. */}
            {enc && tab !== "summary" && <VitalChips vitals={enc.vitals} />}
          </div>
        )}
      </div>

      {/* The row shows five and says so: the rest are on "More", instead of the last tab running off the edge
          half-written. A native select carries the overflow, so it works by keyboard and needs no menu of its own. */}
      <div className="flex items-stretch">
        <Tabs className="min-w-0 flex-1" value={tab} onChange={setTab}
          tabs={tabsShown.map((s) => ({
            id: s, label: LABEL[s],
            count: s === "care" ? open.length || undefined : undefined,
          }))} />
        {tabsRest.length > 0 && (
          <div className="flex items-start border-b border-line pl-4">
            <select aria-label="More tabs" value="" onChange={(e) => setTab(e.target.value as Section)}
              className="fx-toggle cursor-pointer bg-transparent pb-2.5 text-body font-medium text-muted outline-none hover:text-ink">
              <option value="" disabled>More…</option>
              {tabsRest.map((s) => <option key={s} value={s}>{LABEL[s]}</option>)}
            </select>
          </div>
        )}
      </div>

      <div key={tab} className="animate-rise">
        {tab === "summary" && clinical && waiting.length > 0 && (
          <button onClick={() => setTab("clinical")} className={cx("fx-soft mb-4 flex w-full items-center gap-3 rounded-card border px-4 py-3 text-left",
            waiting.some((a) => a.payload.contraindicated || a.safety?.blocked) ? "border-critical-line bg-critical-bg text-critical" : "border-t2-line bg-t2-bg text-t2")}>
            <Icon name={waiting.some((a) => a.payload.contraindicated || a.safety?.blocked) ? "block" : "draw"} size={21} />
            <span className="min-w-0 flex-1 font-semibold">{waiting.some((a) => a.payload.contraindicated || a.safety?.blocked) ? "Unsafe medicine drafted" : `${waiting.length} waiting for a signature`}</span>
            <span className="text-caption font-semibold">Review</span><Icon name="chevron_right" size={18} />
          </button>
        )}
        {tab === "summary" && clinical && enc && (
          <div className="mb-4"><Insight p={p} enc={enc} history={history} orders={suggestions.filter((a) => !a.encounter_id || a.encounter_id === enc.id)} tasks={work} onPrescribe={() => setTab("clinical")} /></div>
        )}
        {tab === "summary" && (
          // Only tiles that carry something. A tile that says "not set" costs the reader a stop and tells them
          // nothing; what is missing is said once, at the end, as something to do.
          <div className="grid gap-3 sm:grid-cols-2">
            <SummaryCard icon="bed" title="Where" onOpen={lens.includes("stay") ? () => setTab("stay") : undefined}
              lines={[b ? `${b.ward} ${b.label} (${b.bed_type})` : enc ? DEPARTMENT_LABEL[enc.department] ?? enc.department : "Not in hospital",
                held ? `Bed held for later: ${held.ward} ${held.label}` : ""]} />
            {(diet || mealNeeds.length > 0) && (
              <SummaryCard icon="restaurant" title="Meals" onOpen={lens.includes("stay") ? () => setTab("stay") : undefined}
                lines={[diet || mealNeeds.join(", "), diet ? mealNeeds.join(", ") : ""]} />
            )}
            {specialCare.length > 0 && (
              <SummaryCard icon="health_and_safety" title="Special care" onOpen={lens.includes("stay") ? () => setTab("stay") : undefined}
                lines={[specialCare.join(", ")]} />
            )}
            {lens.includes("care") && work.length > 0 && (
              worstTask
                ? <SummaryCard icon={worstTask.b.blocked ? "block" : "error"} title="Tasks"
                    tone={worstTask.b.blocked ? "critical" : "warn"} onOpen={() => setTab("care")}
                    lines={[worstTask.b.word, worstTask.t.title, worstTask.b.rule]} />
                : <SummaryCard icon="checklist" title="Tasks" onOpen={() => setTab("care")}
                    lines={[open.length ? `${open.length} open` : "Nothing open", open[0]?.title ?? ""]} />
            )}
            {lens.includes("details") && (payer || nextOfKin) && (
              <SummaryCard icon="badge" title="Front-desk details" onOpen={() => setTab("details")}
                lines={[payer || "Payer not set", nextOfKin ? `Next of kin: ${nextOfKin}` : ""]} />
            )}
            {todo.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 rounded-card bg-surface p-3.5 shadow-card sm:col-span-2">
                <span className="mr-1 flex items-center gap-2 text-caption font-semibold uppercase tracking-[0.06em] text-faint">
                  <Icon name="edit_note" size={16} />Not recorded yet
                </span>
                {todo.map((a) => <Button key={a.label} icon={a.icon} onClick={a.run}>{a.label}</Button>)}
              </div>
            )}
          </div>
        )}
        {tab === "stay" && (enc ? <StayTab p={p} enc={enc} forms={forms} /> : <Card><p className="text-muted">Not in hospital, so there is no stay to set.</p></Card>)}
        {tab === "care" && <CareTab work={work} genes={genes} p={p} onRule={() => setTab(clinical ? "clinical" : "summary")} />}
        {tab === "clinical" && (
          <div className="space-y-4">
            {waiting.length > 0 && (
              <section>
                <h3 className="mb-2 flex items-center gap-2 text-title font-semibold">
                  Waiting for sign-off <span className="grid h-5 min-w-5 place-items-center rounded-full bg-t2-edge px-1.5 text-caption font-bold text-white tnum">{waiting.length}</span>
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
                  Earlier suggestions <span className="text-body font-medium text-muted tnum">{decided.length}</span>
                  <Icon name={past ? "expand_less" : "expand_more"} size={20} className="text-muted" />
                </button>
                {past && <div className="space-y-3">{decided.map((a) => <ApprovalCard key={a.id} a={a} compact />)}</div>}
              </section>
            )}
          </div>
        )}
        {tab === "documents" && (enc ? <CaseFolder encounterId={enc.id} /> : <Card><p className="text-muted">No visit, so no documents.</p></Card>)}
        {/* A short stand-in, not the stay itself: diet and special care never travel in a URL servers log. */}
        {tab === "timeline" && <PatientTimeline patientId={p.id} version={hash(`${suggestions.map((a) => a.status).join("")}-${work.map((t) => t.status).join("")}-${JSON.stringify(stay)}`)} />}
        {tab === "details" && <DetailsTab p={p} forms={forms} />}
      </div>
    </div>
  );
}

/** `tone` is for a tile carrying a safety verdict: it takes the critical treatment the banner above it uses, and
 *  its lines wrap instead of truncating, because a warning is never clipped to fit a tile. */
function SummaryCard({ icon, title, lines, onOpen, tone }: {
  icon: string; title: string; lines: string[]; onOpen?: () => void; tone?: "critical" | "warn";
}) {
  const s = tone === "critical" ? { card: "border border-critical-line bg-critical-bg", head: "text-critical", lead: "text-critical" }
    : tone === "warn" ? { card: "border border-t2-line bg-t2-bg", head: "text-t2", lead: "text-t2" }
    : { card: "bg-surface", head: "text-faint", lead: "text-ink" };
  const body = (
    <>
      <span className={cx("flex items-center gap-2 text-caption font-semibold uppercase tracking-[0.06em]", s.head)}><Icon name={icon} size={16} />{title}</span>
      {lines.filter(Boolean).map((l, i) => (
        <span key={i} className={cx("mt-1 block", !tone && "truncate",
          i === 0 ? cx("text-body", tone ? "font-semibold" : "font-medium", s.lead)
            : i === 1 ? "text-body text-ink-2" : "text-caption text-muted")}>{l}</span>
      ))}
    </>
  );
  return onOpen
    ? <button onClick={onOpen} className={cx("fx-soft block rounded-card p-3.5 text-left shadow-card", s.card, !tone && "hover:bg-elevated")}>{body}</button>
    : <div className={cx("rounded-card p-3.5 shadow-card", s.card)}>{body}</div>;
}

function CareTab({ work, genes, p, onRule }: { work: Task[]; genes: GeneFinding[]; p: Patient; onRule: () => void }) {
  const { go } = useHeal();
  if (!work.length) return <Card><p className="text-muted">No tasks for this visit.</p></Card>;
  return (
    <ul className="space-y-1.5">
      {work.map((t) => {
        // The gene or allergy record wins over the task's own neutral styling. A list that draws "Give
        // carbamazepine" the same as "Take observations" is the list that lets it be given.
        const bad = blockerFor(t, genes, p);
        return (
          <li key={t.id} className={cx("overflow-hidden rounded-[14px] shadow-card",
            bad ? (bad.blocked ? "border border-critical-line bg-critical-bg" : "border border-t2-line bg-t2-bg") : "bg-surface")}>
            <button onClick={() => go("tasks", t.id)}
              className={cx("fx-soft flex w-full items-center gap-3 px-3.5 py-2.5 text-left", !bad && "hover:bg-elevated")}>
              {/* A dose waiting on pharmacy gets the amber hourglass the task list uses, never a tick. */}
              {bad?.blocked
                ? <Icon name="block" size={20} fill className="shrink-0 text-critical" />
                : waitingForPharmacy(t)
                ? <Icon name="hourglass_top" size={20} className="shrink-0 text-t2" />
                : <Icon name={t.status === "done" ? "check_circle" : t.status === "blocked" ? "lock" : t.status === "in_progress" ? "play_circle" : "radio_button_unchecked"}
                    size={20} fill={t.status === "done"} className={t.status === "done" ? "text-ok" : "text-faint"} />}
              <span className="min-w-0 flex-1">
                {bad && (
                  <span className={cx("block text-caption font-bold uppercase tracking-[0.06em]", bad.blocked ? "text-critical" : "text-t2")}>{bad.word}</span>
                )}
                <span className={cx("block truncate text-body", t.status === "done" && "text-muted line-through")}>{t.title}</span>
                <span className="block truncate text-caption text-muted">{t.assigned_role ? ROLE_LABEL[t.assigned_role] : "Olive"}{t.created_at ? ` · ${ago(t.created_at)}` : ""}</span>
                {waitingForPharmacy(t) && (
                  <span className="flex items-center gap-0.5 text-caption font-semibold text-t2"><Icon name="hourglass_top" size={13} />Waiting for pharmacy</span>
                )}
              </span>
              <StatusPill status={t.status} />
            </button>
            {bad && (
              // The rule that blocks it, in words, with a way through to the check itself.
              <p className={cx("flex flex-wrap items-center gap-x-2 gap-y-1 border-t px-3.5 py-1.5 text-caption",
                bad.blocked ? "border-critical-line" : "border-t2-line")}>
                <span className="min-w-0 text-ink-2">{bad.rule}</span>
                <button onClick={onRule} className="font-semibold text-primary hover:underline">{bad.link}</button>
              </p>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** Only what this person actually changed. A value they never touched is left alone, so a colleague's newer
 *  answer is not written back over the top of it. */
function changedOnly(now: Answers, opened: Answers): Record<string, unknown> {
  const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(now)) if (!same(now[k], opened[k])) out[k] = now[k];
  return out;
}

function StayTab({ p, enc, forms }: { p: Patient; enc: Encounter; forms?: StayForms | null }) {
  const { reload, bed } = useHeal();
  const can = !!forms?.can_edit_stay;
  const opened = useRef<Answers>({ ...(enc.stay ?? {}) } as Answers);
  const [answers, setAnswers] = useState<Answers>(() => ({ ...(enc.stay ?? {}) }) as Answers);
  const [move, setMove] = useState<number | null>(null);
  const [hold, setHold] = useState<number | null>((enc.stay?.reserved_bed_id as number | undefined) ?? null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { setHold((enc.stay?.reserved_bed_id as number | undefined) ?? null); }, [enc.stay?.reserved_bed_id]);
  if (!forms) return <Skeleton className="h-64 rounded-card" />;
  const b = bed(enc.bed_id);
  const heldBefore = (enc.stay?.reserved_bed_id as number | undefined) ?? null;
  const mineChanged = Object.keys(changedOnly(answers, opened.current)).length > 0;

  async function save(body: Record<string, unknown>) {
    setBusy(true); setErr(null);
    try {
      await patch(`/api/encounters/${enc.id}/stay`, body);
      if (body.answers) opened.current = { ...(opened.current), ...(body.answers as Answers) };
      await reload(); setMove(null);
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }
  if (!can) {
    const lines = answerLines(forms.stay, enc.stay as Record<string, unknown>);
    return (
      <Card title="Room and services" icon="room_service">
        <dl className="grid grid-cols-[140px_1fr] gap-x-3 gap-y-1.5 text-body">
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
      <Card title="Room, meals and care" icon="room_service" help="The kitchen, housekeeping and infection control are told automatically.">
        <ChoiceForm fields={forms.stay} answers={answers} onChange={setAnswers} />
        <div className="mt-5 flex flex-wrap items-center gap-2">
          <Button variant="primary" icon="check" disabled={busy || !mineChanged} onClick={() => save({ answers: changedOnly(answers, opened.current) })}>{busy ? "Saving…" : "Save"}</Button>
          <Button variant="ghost" disabled={busy} onClick={() => setAnswers({ ...opened.current })}>Undo changes</Button>
          {!mineChanged && <span className="text-caption text-muted">Nothing changed yet.</span>}
        </div>
      </Card>
      {err && <ErrorNote error={err} />}
    </div>
  );
}

function DetailsTab({ p, forms }: { p: Patient; forms?: StayForms | null }) {
  const { reload } = useHeal();
  const start = useMemo(() => ({ phone: p.phone ?? undefined, ...(p.profile ?? {}) }) as Answers, [p]);
  const opened = useRef<Answers>(start);
  const [answers, setAnswers] = useState<Answers>(start);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const mineChanged = Object.keys(changedOnly(answers, opened.current)).length > 0;
  if (!forms) return <Skeleton className="h-64 rounded-card" />;
  if (!forms.can_edit_profile) {
    const lines = answerLines(forms.profile, start as Record<string, unknown>);
    return (
      <Card title="Front-desk details" icon="badge">
        {lines.length ? <dl className="grid grid-cols-[160px_1fr] gap-x-3 gap-y-1.5 text-body">
          {lines.map(([k, v]) => <Fragment key={k}><dt className="text-muted">{k}</dt><dd>{v}</dd></Fragment>)}
        </dl> : <p className="text-muted">Nothing recorded yet.</p>}
      </Card>
    );
  }
  async function save() {
    const change = changedOnly(answers, opened.current);
    setBusy(true); setErr(null);
    try {
      await patch(`/api/patients/${p.id}/profile`, { answers: change });
      opened.current = { ...opened.current, ...(change as Answers) };
      await reload();
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }
  return (
    <Card title="Front-desk details" icon="badge">
      <ChoiceForm fields={forms.profile} answers={answers} onChange={setAnswers} />
      {err && <div className="mt-3"><ErrorNote error={err} /></div>}
      <div className="mt-5 flex flex-wrap items-center gap-2">
        <Button variant="primary" icon="check" disabled={busy || !mineChanged} onClick={save}>{busy ? "Saving…" : "Save"}</Button>
        <Button variant="ghost" disabled={busy} onClick={() => setAnswers({ ...opened.current })}>Undo changes</Button>
        {!mineChanged && <span className="text-caption text-muted">Nothing changed yet.</span>}
      </div>
    </Card>
  );
}

