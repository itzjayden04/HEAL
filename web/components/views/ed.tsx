"use client";
import { useEffect, useMemo, useState } from "react";
import { post } from "@/lib/api";
import { age, edWait, minutesSince } from "@/lib/format";
import { useHeal } from "@/lib/store";
import type { Encounter, Vitals } from "@/lib/types";
import { ApprovalCard, PatientBanner, PatientLine, VitalsGrid } from "../clinical";
import { GeneChips, genesFor, KidneyValue, openOnClinical, useGeneAlerts } from "../genes";
import {
  Button, Card, cx, Empty, ErrorNote, Field, Icon, inputCls, KeyValue, PageHeader, Pill, SearchInput, Segmented,
  Skeleton, Stat, StatGrid, StatusPill, TRIAGE_NAME, TriagePill, tableCls } from "../ui";

const byWait = (a: Encounter, b: Encounter) => +new Date(a.arrived_at) - +new Date(b.arrived_at);

/**
 * How long someone has waited. Only a wait past the four-hour target is coloured: a column where every cell
 * is red carries no information. A value too large to be a real wait is annotated, never printed flatly —
 * "30 d" in red on every row said only that the arrival times are wrong.
 */
function Wait({ mins, className }: { mins: number; className?: string }) {
  const w = edWait(mins);
  return (
    <span className={cx("inline-block whitespace-nowrap", w.over ? "font-semibold text-critical" : "text-muted", className)}>
      <span className="tnum">{w.text}</span>
      {/* The note sits under the figure, so annotating a bad record does not widen the column it sits in. */}
      {w.note && <span className="block text-caption font-normal text-faint">{w.note}</span>}
    </span>
  );
}

/** Acuity with the level's name on it: the number alone has no legend anywhere, and "–" is not a level. */
function Acuity({ level }: { level: number | null }) {
  if (level) return <TriagePill level={level} withLabel />;
  return (
    <span className="inline-flex h-5 items-center whitespace-nowrap rounded-full border border-dashed border-line-strong px-2 text-caption text-muted">
      Not triaged
    </span>
  );
}

// ---------------------------------------------------------------- ED nurse: triage
export function Triage() {
  const { encounters, patient, approvals, param, go, bed } = useHeal();
  const ed = encounters.filter((e) => e.department === "ed");
  const asking = (e: Encounter) => approvals.some((a) => a.encounter_id === e.id && a.action === "triage_level" && a.status === "pending");
  const queue = useMemo(() => [
    ...ed.filter((e) => !e.triage_level).sort((a, b) => Number(asking(b)) - Number(asking(a)) || byWait(a, b)),
    ...ed.filter((e) => e.triage_level).sort((a, b) => a.triage_level! - b.triage_level! || byWait(a, b)),
  ], [ed, approvals]); // eslint-disable-line react-hooks/exhaustive-deps
  // The patient on screen is held, never recomputed from "first in the list" on a refresh: a colleague triaging
  // someone else must not move this nurse onto another patient between looking and tapping.
  const [held, setHeld] = useState<number | null>(null);
  const chosen = param && /^\d+$/.test(param) ? Number(param) : held;
  useEffect(() => {
    if (chosen == null && queue.length) setHeld(queue[0].id);
  }, [chosen, queue]);
  const selected = queue.find((e) => e.id === chosen) ?? null;
  const movedOn = chosen != null && !selected;
  const [q, setQ] = useState("");
  const shown = queue.filter((e) => {
    const p = patient(e.patient_id);
    return !q || `${p?.full_name} ${p?.mrn} ${e.chief_complaint}`.toLowerCase().includes(q.toLowerCase());
  });
  const untriaged = ed.filter((e) => !e.triage_level).length;

  return (
    <>
      <PageHeader
        eyebrow="Emergency department"
        title="Triage"
        subtitle="Record vitals, ask the Triage Agent for a level, then confirm it. The level only changes when you approve."
        actions={<><Pill tone={untriaged ? "warn" : "ok"} icon={untriaged ? "schedule" : "check"}>{untriaged} waiting for triage</Pill></>}
      />
      <div className="grid gap-5 @4xl/page:grid-golden-list">
        <Card bodyClass="p-2" className="self-start">
          <div className="p-2 pb-3"><SearchInput value={q} onChange={setQ} placeholder="Filter by name, MRN, complaint" /></div>
          <ul className="max-h-[calc(100dvh-280px)] space-y-1 overflow-y-auto scrollbar-thin">
            {shown.map((e) => {
              const p = patient(e.patient_id);
              const m = minutesSince(e.arrived_at);
              const active = e.id === selected?.id;
              return (
                <li key={e.id}>
                  <button
                    onClick={() => { setHeld(e.id); go("triage", e.id); }}
                    className={cx("w-full rounded-lg border px-3 py-2.5 text-left transition-colors",
                      active ? "border-primary-line bg-primary-soft/60" : "border-transparent hover:bg-canvas")}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate font-medium">{p?.full_name} <span className="font-normal text-muted">{p && age(p.date_of_birth)}{p?.sex}</span></span>
                      <Wait mins={m} className="text-caption font-medium" />
                    </div>
                    <p className="mt-0.5 line-clamp-1 text-body text-muted">{e.chief_complaint}</p>
                    <div className="mt-2 flex items-center gap-2">
                      <Acuity level={e.triage_level} />
                      {asking(e) && <Pill tone="warn" icon="front_hand">Suggestion ready</Pill>}
                      {e.bed_id && <span className="ml-auto text-caption text-faint">{bed(e.bed_id)?.label}</span>}
                    </div>
                  </button>
                </li>
              );
            })}
            {shown.length === 0 && <li className="px-3 py-6 text-center text-muted">No match.</li>}
          </ul>
        </Card>
        {selected ? <TriageDetail key={selected.id} e={selected} />
          : movedOn ? (
            <Card>
              <Empty icon="person_off" title="This patient has moved on">
                They are no longer in the triage queue. Pick the next patient from the list.
              </Empty>
            </Card>
          ) : <Card><Empty title="Nobody waiting">New arrivals from the front desk appear here.</Empty></Card>}
      </div>
    </>
  );
}

const FIELDS: { key: keyof Vitals; label: string; unit: string; step?: string; info?: string }[] = [
  { key: "hr", label: "Heart rate", unit: "bpm" }, { key: "sbp", label: "Systolic", unit: "mmHg" },
  { key: "dbp", label: "Diastolic", unit: "mmHg" }, { key: "rr", label: "Resp rate", unit: "/min" },
  { key: "spo2", label: "SpO₂", unit: "%", info: "SpO2" }, { key: "temp", label: "Temp", unit: "°C", step: "0.1" },
  { key: "gcs", label: "GCS", unit: "/15", info: "GCS" }, { key: "pain", label: "Pain", unit: "/10" },
];

function TriageDetail({ e }: { e: Encounter }) {
  const { patient, approvals, reload, persona, bed, role, go } = useHeal();
  const p = patient(e.patient_id)!;
  const [form, setForm] = useState<Record<string, string>>({});
  const [editing, setEditing] = useState(Object.keys(e.vitals).length === 0);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  // The 15 s refresh must never wipe what the nurse is typing: sync from the record only while the form is closed.
  useEffect(() => {
    if (editing) return;
    setForm(Object.fromEntries(FIELDS.map((f) => [f.key, e.vitals[f.key]?.toString() ?? ""])));
  }, [e.vitals, editing]);

  const suggestion = approvals.filter((a) => a.encounter_id === e.id && a.action === "triage_level")
    .sort((a, b) => +new Date(b.created_at) - +new Date(a.created_at))[0];
  const hasVitals = Object.keys(e.vitals).length > 0;

  async function run(label: string, fn: () => Promise<unknown>) {
    setBusy(label);
    setErr(null);
    try { await fn(); await reload(); } catch (x) { setErr((x as Error).message); } finally { setBusy(null); }
  }

  const saveVitals = () => run("save", async () => {
    const vitals = Object.fromEntries(Object.entries(form).map(([k, v]) => [k, v === "" ? null : Number(v)]));
    await post(`/api/encounters/${e.id}/vitals`, { vitals, recorded_by: persona.name });
    setEditing(false);
  });
  const ask = () => run("ask", () => post(`/api/agents/triage_agent/tools/ed.suggest_triage`, { args: { encounter_id: e.id } }));

  return (
    <div className="min-w-0 space-y-5">
      <Card>
        <PatientBanner p={p} extra={<span className="ml-auto"><Acuity level={e.triage_level} /></span>} />
        <dl className="mt-4 grid grid-cols-2 gap-4 border-t border-line pt-4 sm:grid-cols-5">
          <KeyValue label="Complaint">{e.chief_complaint}</KeyValue>
          <KeyValue label="Waiting"><Wait mins={minutesSince(e.arrived_at)} /></KeyValue>
          <KeyValue label="Location">{bed(e.bed_id)?.label ?? "Waiting room"}</KeyValue>
          <KeyValue label="Weight"><span className="tnum">{p.weight_kg != null ? `${p.weight_kg} kg` : "not recorded"}</span></KeyValue>
          {/* A low eGFR decides doses. It carries its own weighting from the shared component, so it is never
              read as just another number beside the body weight. */}
          <KeyValue label="Kidneys" info="eGFR"><KidneyValue p={p} label={null} /></KeyValue>
        </dl>
      </Card>

      <div className="grid gap-5 @6xl/page:grid-golden">
        <Card
          title="Vitals"
          icon="monitor_heart"
          subtitle={hasVitals ? "Latest set" : "Not recorded yet"}
          action={hasVitals && !editing && <Button size="sm" icon="edit" onClick={() => setEditing(true)}>Update</Button>}
        >
          {editing ? (
            <>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {FIELDS.map((f) => (
                  <Field key={f.key} label={f.label} hint={f.unit} info={f.info}>
                    <input type="number" inputMode="decimal" step={f.step ?? "1"} value={form[f.key] ?? ""}
                      onChange={(x) => setForm({ ...form, [f.key]: x.target.value })} className={cx(inputCls, "tnum")} />
                  </Field>
                ))}
              </div>
              <div className="mt-4 flex gap-2">
                <Button variant="primary" icon="save" disabled={busy !== null} onClick={saveVitals}>{busy === "save" ? "Saving…" : "Save vitals"}</Button>
                {hasVitals && <Button variant="ghost" onClick={() => setEditing(false)}>Cancel</Button>}
              </div>
            </>
          ) : (
            <VitalsGrid vitals={e.vitals} />
          )}
        </Card>

        <div className="space-y-3">
          <Card info="Triage level" title="Triage Agent" icon="smart_toy" subtitle="Fixed early-warning score. You confirm the level.">
            <p className="text-muted">
              {!hasVitals ? "Record vitals first, then ask for a suggestion."
                : suggestion?.status === "pending" ? "A suggestion is waiting for you below."
                : "Ask the agent to score the latest vitals."}
            </p>
            <Button className="mt-3 w-full" variant={suggestion?.status === "pending" ? "secondary" : "primary"} icon="auto_awesome"
              disabled={!hasVitals || busy !== null || editing} onClick={ask}>
              {busy === "ask" ? "Scoring…" : suggestion?.status === "pending" ? "Score again" : "Suggest triage level"}
            </Button>
          </Card>
          {err && <ErrorNote error={err} />}
          {/* keyed on the suggestion: a new score must never be signed with the level the last one held */}
          {suggestion && <ApprovalCard key={suggestion.id} a={suggestion} />}
          {(role === "ed_nurse" || role === "ed_physician") && (
            <Card title="Set the level yourself" icon="emergency" subtitle="Your judgement. A pending suggestion is closed with your level.">
              <div className="grid grid-cols-5 gap-1.5">
                {[1, 2, 3, 4, 5].map((l) => (
                  <button key={l} type="button" disabled={busy !== null} onClick={() => run("set", () => post(`/api/encounters/${e.id}/triage`, { level: l }))}
                    aria-pressed={e.triage_level === l} title={TRIAGE_NAME[l]}
                    className={cx("fx-toggle rounded-[10px] border px-1 py-1.5 text-center", e.triage_level === l ? "border-primary bg-primary-soft" : "border-line hover:border-line-strong")}>
                    <span className="block text-title font-bold tnum">{l}</span><span className="block truncate text-caption text-muted">{TRIAGE_NAME[l]}</span>
                  </button>
                ))}
              </div>
              <Button size="sm" variant="ghost" icon="bed" className="mt-3" onClick={() => go("patients", p.id)}>Choose a bed or room</Button>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- ED board
export function EdBoard({ mine = false }: { mine?: boolean }) {
  const { encounters, patient, bed, go, status } = useHeal();
  const [filter, setFilter] = useState<"all" | "waiting" | "in_treatment">("all");
  const [q, setQ] = useState("");
  const ed = encounters.filter((e) => e.department === "ed").sort((a, b) => (a.triage_level ?? 9) - (b.triage_level ?? 9) || byWait(a, b));
  const rows = ed.filter((e) => filter === "all" || e.status === filter).filter((e) => {
    const p = patient(e.patient_id);
    return !q || `${p?.full_name} ${p?.mrn} ${e.chief_complaint} ${bed(e.bed_id)?.label}`.toLowerCase().includes(q.toLowerCase());
  });
  const waits = ed.map((e) => minutesSince(e.arrived_at)).sort((a, b) => a - b);
  const median = edWait(waits.length ? waits[Math.floor(waits.length / 2)] : 0);
  const longest = edWait(waits.at(-1) ?? 0);

  return (
    <>
      <PageHeader eyebrow="Emergency department" title={mine ? "My patients" : "ED board"} info="ED board" subtitle="Live census, sorted by acuity then wait." />
      <StatGrid className="mb-5">
        <Stat weight="hero" info="Triage" label="Untriaged" value={ed.filter((e) => !e.triage_level).length} icon="monitor_heart" tone={ed.some((e) => !e.triage_level) ? "critical" : "ok"} ring={ed.length ? ed.filter((e) => e.triage_level).length / ed.length : 1} hint="Ring shows how many are triaged" />
        <Stat label="Waiting for a bed" value={ed.filter((e) => e.status === "waiting").length} icon="chair" tone={ed.some((e) => e.status === "waiting") ? "warn" : undefined} />
        <Stat label="In department" value={ed.length} icon="groups" tone="info" ring={ed.length ? ed.filter((e) => e.bed_id).length / ed.length : 0} hint={`${ed.filter((e) => e.bed_id).length} in cubicles`} />
        {/* When the arrival times themselves are out, the tile says so rather than reporting a median of them. */}
        <Stat weight="minor" label="Median wait" value={median.text} icon="schedule"
          hint={!waits.length ? undefined : median.note ? "Arrival times need checking" : `Longest ${longest.text}${longest.note ? " — check this record" : ""}`} />
      </StatGrid>
      <Card bodyClass="">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3">
          <Segmented value={filter} onChange={setFilter} options={[
            { id: "all", label: "All", count: ed.length },
            { id: "waiting", label: "Waiting", count: ed.filter((e) => e.status === "waiting").length },
            { id: "in_treatment", label: "In treatment", count: ed.filter((e) => e.status === "in_treatment").length },
          ]} />
          <SearchInput value={q} onChange={setQ} placeholder="Filter patient or bed" className="w-full sm:w-64" />
        </div>
        {status === "loading" ? (
          <div className="space-y-2 p-4">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-11" />)}</div>
        ) : rows.length === 0 ? (
          <Empty icon="bed" title="Nothing waiting for you">No patients match this view.</Empty>
        ) : (
          <div className="overflow-x-auto">
            <table className={cx(tableCls, "min-w-[760px]")}>
              <thead>
                <tr>
                  <th>Bed</th><th>Patient</th><th>Acuity</th>
                  <th>Complaint</th><th>HR · SpO₂</th>
                  {/* The target is named in the heading, so a red cell below needs no explaining. */}
                  <th>Waiting <span className="font-normal normal-case text-faint">target 4 h</span></th><th>Status</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((e) => {
                  const m = minutesSince(e.arrived_at);
                  const v = e.vitals;
                  return (
                    <tr key={e.id} onClick={() => go("patient", e.patient_id)} className="cursor-pointer transition-colors hover:bg-canvas">
                      <td><span className="whitespace-nowrap rounded-md bg-well px-1.5 py-0.5 font-mono text-caption text-ink-2">{bed(e.bed_id)?.label ?? "Waiting room"}</span></td>
                      <td><PatientLine p={patient(e.patient_id)} /></td>
                      <td><Acuity level={e.triage_level} /></td>
                      <td className="max-w-64 truncate text-ink-2" title={e.chief_complaint ?? ""}>{e.chief_complaint}</td>
                      {/* each value stands on its own: a low SpO2 must show even when no heart rate was taken */}
                      <td className="whitespace-nowrap text-ink-2 tnum">
                        {v.hr != null ? v.hr : <span className="text-faint">not taken</span>}
                        <span className="text-faint"> · </span>
                        {v.spo2 != null
                          ? <span className={cx(v.spo2 < 94 && "font-semibold text-critical")}>{v.spo2}%</span>
                          : <span className="text-faint">not taken</span>}
                      </td>
                      <td><Wait mins={m} className="font-medium" /></td>
                      <td><StatusPill status={e.status} /></td>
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

// ---------------------------------------------------------------- ED physician overview
export function PhysicianOverview() {
  const { encounters, pending, patient, go, bed } = useHeal();
  const ed = encounters.filter((e) => e.department === "ed").sort((a, b) => (a.triage_level ?? 9) - (b.triage_level ?? 9));
  const genes = useGeneAlerts();
  // The gene detail is already on every card that needs it: the sign-off cards carry the warning for the drug
  // they suggest, and each patient row below carries its own chips. A third copy as a three-row panel pushed
  // the first sign-off off the screen, so this is one line that opens the names when they are wanted.
  const here = new Set(encounters.map((e) => e.patient_id));
  const geneRows = (genes?.alerts ?? []).filter((a) => here.has(a.patient_id));
  const [geneOpen, setGeneOpen] = useState(false);

  return (
    <>
      <PageHeader eyebrow="Emergency department" title="Needs your sign-off" info="Sign-off"
        subtitle="Your agents drafted these. Nothing clinical happens until you sign."
        actions={pending.length > 0
          ? <Button size="sm" variant="ghost" onClick={() => go("approvals")}>Open queue <Icon name="arrow_forward" size={15} /></Button>
          : undefined} />
      {geneRows.length > 0 && (
        <section className="mb-5">
          <button onClick={() => setGeneOpen(!geneOpen)} aria-expanded={geneOpen}
            className="flex w-full items-center gap-2 rounded-card border border-t2-line bg-t2-bg/50 px-3 py-2 text-left hover:bg-t2-bg">
            <Icon name="genetics" size={17} className="shrink-0 text-t2" />
            <span className="min-w-0 flex-1 text-ink-2">
              {geneRows.length} {geneRows.length === 1 ? "patient has" : "patients have"} gene results that change prescribing
            </span>
            <Icon name={geneOpen ? "expand_less" : "expand_more"} size={18} className="shrink-0 text-faint" />
          </button>
          {geneOpen && (
            <ul className="mt-1 divide-y divide-line overflow-hidden rounded-card bg-surface shadow-card">
              {geneRows.map((r) => (
                <li key={r.patient_id}>
                  <button onClick={() => { openOnClinical(r.patient_id); go("patient", r.patient_id); }}
                    title="Opens this patient's Clinical tab, where Prescribe safely is"
                    className="flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-canvas">
                    <span className="min-w-0 flex-1 truncate font-medium">{r.name}</span>
                    <GeneChips items={r.items} />
                    <Icon name="chevron_right" size={18} className="shrink-0 text-faint" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
      <div className="mb-6 grid gap-5 @4xl/page:grid-golden">
        <section className="min-w-0">
          {pending.length === 0 ? (
            <Card><Empty title="Nothing waiting for you">New agent suggestions will appear here.</Empty></Card>
          ) : (
            <div className="space-y-3">{pending.map((a) => <ApprovalCard key={a.id} a={a} compact />)}</div>
          )}
        </section>
        <Card title="Your patients" icon="stethoscope" bodyClass="px-2 pb-2" action={<Button size="sm" variant="ghost" onClick={() => go("ed-board")}>Board</Button>}>
          <ul>
            {ed.map((e) => (
              <li key={e.id}>
                <button onClick={() => go("patient", e.patient_id)} className="flex w-full flex-wrap items-center gap-x-3 gap-y-1.5 rounded-lg px-2 py-2.5 text-left hover:bg-canvas">
                  <Acuity level={e.triage_level} />
                  {/* The name and the complaint are what the row is for, so they hold the width. The gene chip and
                      the room are context: when the row runs out of space they drop to a line of their own instead
                      of squeezing the name down to a few characters, which is what used to happen on a phone —
                      "Severe stabbing pain in the right cheek" rendered in 36px, and every row looked alike. */}
                  <span className="min-w-0 flex-1 basis-[11rem]">
                    <span className="block truncate font-medium">{patient(e.patient_id)?.full_name}</span>
                    <span className="block truncate text-caption text-muted">{e.chief_complaint}</span>
                  </span>
                  <span className="flex shrink-0 items-center gap-2 max-[520px]:pl-8">
                    <GeneChips items={genesFor(genes, e.patient_id)} />
                    <span className="text-caption text-muted">{bed(e.bed_id)?.label ?? "Waiting room"}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </Card>
      </div>
      {/* No tile row here. It repeated the sign-off count the heading, the sidebar badge and the header
          already carry, and told the reader to scroll back up to the cards they had just scrolled past. */}
    </>
  );
}
