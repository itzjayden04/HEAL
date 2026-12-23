"use client";
import { useEffect, useMemo, useState } from "react";
import { post } from "@/lib/api";
import { age, duration, greeting, minutesSince } from "@/lib/format";
import { useHeal } from "@/lib/store";
import type { Encounter, Vitals } from "@/lib/types";
import { ApprovalCard, PatientBanner, PatientLine, VitalsGrid } from "../clinical";
import { GeneAlertStrip, GeneChips, genesFor, useGeneAlerts } from "../genes";
import {
  Button, Card, cx, Empty, ErrorNote, Field, Icon, inputCls, KeyValue, PageHeader, Pill, SearchInput, Segmented,
  Skeleton, Stat, StatGrid, StatusPill, TierBadge, TRIAGE_NAME, TriagePill, tableCls } from "../ui";

const byWait = (a: Encounter, b: Encounter) => +new Date(a.arrived_at) - +new Date(b.arrived_at);
const waitTone = (m: number) => (m > 240 ? "text-critical" : m > 120 ? "text-t2" : "text-muted");

// ---------------------------------------------------------------- ED nurse: triage
export function Triage() {
  const { encounters, patient, approvals, param, go, bed } = useHeal();
  const ed = encounters.filter((e) => e.department === "ed");
  const asking = (e: Encounter) => approvals.some((a) => a.encounter_id === e.id && a.action === "triage_level" && a.status === "pending");
  const queue = useMemo(() => [
    ...ed.filter((e) => !e.triage_level).sort((a, b) => Number(asking(b)) - Number(asking(a)) || byWait(a, b)),
    ...ed.filter((e) => e.triage_level).sort((a, b) => a.triage_level! - b.triage_level! || byWait(a, b)),
  ], [ed, approvals]); // eslint-disable-line react-hooks/exhaustive-deps
  const selected = queue.find((e) => String(e.id) === param) ?? queue[0];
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
                    onClick={() => go("triage", e.id)}
                    className={cx("w-full rounded-lg border px-3 py-2.5 text-left transition-colors",
                      active ? "border-primary-line bg-primary-soft/60" : "border-transparent hover:bg-canvas")}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate font-medium">{p?.full_name} <span className="font-normal text-muted">{p && age(p.date_of_birth)}{p?.sex}</span></span>
                      <span className={cx("text-[12px] font-medium tnum", waitTone(m))}>{duration(m)}</span>
                    </div>
                    <p className="mt-0.5 line-clamp-1 text-[12.5px] text-muted">{e.chief_complaint}</p>
                    <div className="mt-2 flex items-center gap-2">
                      <TriagePill level={e.triage_level} withLabel={!e.triage_level} />
                      {asking(e) && <Pill tone="warn" icon="front_hand">Suggestion ready</Pill>}
                      {e.bed_id && <span className="ml-auto text-[11px] text-faint">{bed(e.bed_id)?.label}</span>}
                    </div>
                  </button>
                </li>
              );
            })}
            {shown.length === 0 && <li className="px-3 py-6 text-center text-muted">No match.</li>}
          </ul>
        </Card>
        {selected ? <TriageDetail key={selected.id} e={selected} /> : <Card><Empty title="Nobody waiting">New arrivals from the front desk appear here.</Empty></Card>}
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
  useEffect(() => {
    setForm(Object.fromEntries(FIELDS.map((f) => [f.key, e.vitals[f.key]?.toString() ?? ""])));
  }, [e.vitals]);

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
        <PatientBanner p={p} extra={<span className="ml-auto"><TriagePill level={e.triage_level} withLabel /></span>} />
        <dl className="mt-4 grid grid-cols-2 gap-4 border-t border-line pt-4 sm:grid-cols-4">
          <KeyValue label="Complaint">{e.chief_complaint}</KeyValue>
          <KeyValue label="Waiting"><span className="tnum">{duration(minutesSince(e.arrived_at))}</span></KeyValue>
          <KeyValue label="Location">{bed(e.bed_id)?.label ?? "Waiting room"}</KeyValue>
          <KeyValue label="Weight · eGFR" info="eGFR"><span className="tnum">{p.weight_kg ?? "–"} kg · {p.egfr ?? "–"}</span></KeyValue>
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
          <Card info="Triage level" title="Triage Agent" icon="smart_toy" subtitle="Fixed early-warning score. You confirm the level." action={<TierBadge tier="T2" short />}>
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
          {suggestion && <ApprovalCard a={suggestion} />}
          {(role === "ed_nurse" || role === "ed_physician") && (
            <Card title="Set the level yourself" icon="emergency" subtitle="Your judgement. A pending suggestion is closed with your level.">
              <div className="grid grid-cols-5 gap-1.5">
                {[1, 2, 3, 4, 5].map((l) => (
                  <button key={l} type="button" disabled={busy !== null} onClick={() => run("set", () => post(`/api/encounters/${e.id}/triage`, { level: l }))}
                    aria-pressed={e.triage_level === l} title={TRIAGE_NAME[l]}
                    className={cx("fx-toggle rounded-[10px] border px-1 py-1.5 text-center", e.triage_level === l ? "border-primary bg-primary-soft" : "border-line hover:border-line-strong")}>
                    <span className="block text-[15px] font-bold tnum">{l}</span><span className="block truncate text-[10px] text-muted">{TRIAGE_NAME[l]}</span>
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
  const median = waits.length ? waits[Math.floor(waits.length / 2)] : 0;

  return (
    <>
      <PageHeader eyebrow="Emergency department" title={mine ? "My patients" : "ED board"} info="ED board" subtitle="Live census, sorted by acuity then wait." />
      <StatGrid className="mb-5">
        <Stat weight="hero" info="Triage" label="Untriaged" value={ed.filter((e) => !e.triage_level).length} icon="monitor_heart" tone={ed.some((e) => !e.triage_level) ? "critical" : "ok"} ring={ed.length ? ed.filter((e) => e.triage_level).length / ed.length : 1} hint="Ring shows how many are triaged" />
        <Stat label="Waiting for a bed" value={ed.filter((e) => e.status === "waiting").length} icon="chair" tone={ed.some((e) => e.status === "waiting") ? "warn" : undefined} />
        <Stat label="In department" value={ed.length} icon="groups" tone="info" ring={ed.length ? ed.filter((e) => e.bed_id).length / ed.length : 0} hint={`${ed.filter((e) => e.bed_id).length} in cubicles`} />
        <Stat weight="minor" label="Median wait" value={duration(median)} icon="schedule" hint={waits.length ? `Longest ${duration(waits.at(-1)!)}` : undefined} />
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
                  <th>Complaint</th><th>HR · SpO₂</th><th>Waiting</th><th>Status</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((e) => {
                  const m = minutesSince(e.arrived_at);
                  const v = e.vitals;
                  return (
                    <tr key={e.id} onClick={() => go("patient", e.patient_id)} className="cursor-pointer transition-colors hover:bg-canvas">
                      <td><span className="whitespace-nowrap rounded-md bg-well px-1.5 py-0.5 font-mono text-[12px] text-ink-2">{bed(e.bed_id)?.label ?? "WR"}</span></td>
                      <td><PatientLine p={patient(e.patient_id)} /></td>
                      <td><TriagePill level={e.triage_level} /></td>
                      <td className="max-w-64 truncate text-ink-2" title={e.chief_complaint ?? ""}>{e.chief_complaint}</td>
                      <td className="whitespace-nowrap text-ink-2 tnum">{v.hr ? <>{v.hr} <span className="text-faint">·</span> <span className={cx((v.spo2 ?? 100) < 94 && "font-semibold text-critical")}>{v.spo2}%</span></> : <span className="text-faint">–</span>}</td>
                      <td className={cx("font-medium tnum", waitTone(m))}>{duration(m)}</td>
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
  const { encounters, pending, persona, patient, go, approvals, bed } = useHeal();
  const ed = encounters.filter((e) => e.department === "ed").sort((a, b) => (a.triage_level ?? 9) - (b.triage_level ?? 9));
  const decidedToday = approvals.filter((a) => a.status !== "pending" && a.decided_by === persona.name).length;
  const name = persona.name.replace(/^Dr\.\s*/, "").split(" ").at(-1);
  const genes = useGeneAlerts();

  return (
    <>
      <PageHeader eyebrow="Emergency department" title={`${greeting()}, Dr. ${name}`} subtitle="Your agents have drafted the work below. Nothing clinical happens until you sign it." />
      <GeneAlertStrip patientIds={encounters.map((e) => e.patient_id)} title="Gene alerts for patients in hospital" />
      <div className="mb-6 grid gap-5 @4xl/page:grid-golden">
        <section className="min-w-0">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-title font-semibold">Needs your sign-off</h2>
            {pending.length > 0 && <Button size="sm" variant="ghost" onClick={() => go("approvals")}>Open queue <Icon name="arrow_forward" size={15} /></Button>}
          </div>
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
                <button onClick={() => go("patient", e.patient_id)} className="flex w-full items-center gap-3 rounded-lg px-2 py-2.5 text-left hover:bg-canvas">
                  <TriagePill level={e.triage_level} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{patient(e.patient_id)?.full_name}</span>
                    <span className="block truncate text-[12px] text-muted">{e.chief_complaint}</span>
                  </span>
                  <GeneChips items={genesFor(genes, e.patient_id)} />
                  <span className="text-[11px] text-faint">{bed(e.bed_id)?.label ?? "WR"}</span>
                </button>
              </li>
            ))}
          </ul>
        </Card>
      </div>
      <StatGrid className="mb-2 @4xl/page:grid-cols-4!">
        <Stat weight="minor" info="Sign-off" label="Waiting for your sign-off" value={pending.length} icon="front_hand" hint={pending.length ? "Review them above" : "Nothing waiting"} />
        <Stat weight="minor" label="Patients under care" value={ed.length} icon="groups" />
        <Stat weight="minor" info="Triage level" label="High acuity (L1–2)" value={ed.filter((e) => (e.triage_level ?? 9) <= 2).length} icon="emergency" />
        <Stat weight="minor" label="Signed by you" value={decidedToday} icon="task_alt" hint="This session" />
      </StatGrid>
    </>
  );
}
