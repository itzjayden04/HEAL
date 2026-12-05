"use client";
import { useState } from "react";
import { patch } from "@/lib/api";
import { age, duration, minutesSince, titleCase } from "@/lib/format";
import { ROLE_LABEL } from "@/lib/roles";
import { useHeal } from "@/lib/store";
import type { Bed, Encounter, Task, Vitals } from "@/lib/types";
import { PatientBanner, VitalsGrid } from "../clinical";
import {
  AllergyChip, Avatar, Button, Card, cx, Empty, ErrorNote, Icon, PageHeader, Pill, Segmented, Stat, StatGrid, TierBadge,
} from "../ui";

const WARDS = ["Ward 3A", "Ward 3B"];

/** Simplified NEWS2 from the latest vitals. Display only; the triage tool owns the real rule. */
export function news(v: Vitals) {
  let s = 0;
  if (v.rr != null) s += v.rr <= 8 || v.rr >= 25 ? 3 : v.rr >= 21 ? 2 : v.rr <= 11 ? 1 : 0;
  if (v.spo2 != null) s += v.spo2 <= 91 ? 3 : v.spo2 <= 93 ? 2 : v.spo2 <= 95 ? 1 : 0;
  if (v.sbp != null) s += v.sbp <= 90 || v.sbp >= 220 ? 3 : v.sbp <= 100 ? 2 : v.sbp <= 110 ? 1 : 0;
  if (v.hr != null) s += v.hr <= 40 || v.hr >= 131 ? 3 : v.hr >= 111 ? 2 : v.hr <= 50 || v.hr >= 91 ? 1 : 0;
  if (v.temp != null) s += v.temp <= 35 ? 3 : v.temp >= 39.1 ? 2 : v.temp <= 36 || v.temp >= 38.1 ? 1 : 0;
  return s;
}
const newsTone = (s: number): "critical" | "warn" | "ok" => (s >= 5 ? "critical" : s >= 3 ? "warn" : "ok");

const BED_STYLE: Record<string, { label: string; icon: string; cls: string }> = {
  free: { label: "Ready", icon: "check_circle", cls: "text-ok" },
  cleaning: { label: "Cleaning", icon: "mop", cls: "text-t1" },
  blocked: { label: "Out of service", icon: "block", cls: "text-faint" },
};

// ---------------------------------------------------------------- my ward
export function Ward() {
  const { beds, encounters, patient, tasks, role, go } = useHeal();
  const [ward, setWard] = useState(WARDS[0]);
  const wardBeds = beds.filter((b) => b.ward === ward);
  const encFor = (b: Bed) => encounters.find((e) => e.bed_id === b.id);
  const occupied = wardBeds.filter((b) => b.status === "occupied");
  const mine = tasks.filter((t) => t.assigned_role === role && t.status !== "done");
  const scores = occupied.map((b) => news(encFor(b)?.vitals ?? {}));

  return (
    <>
      <PageHeader eyebrow="Inpatient" title={ward} subtitle="Acute medicine. Tap a bed to open the patient."
        actions={<Segmented value={ward} onChange={setWard} options={WARDS.map((w) => ({ id: w, label: w.replace("Ward ", "") }))} />} />
      <StatGrid className="mb-5">
        <Stat weight="hero" label="Occupancy" value={`${occupied.length}/${wardBeds.length}`} icon="bed" ring={occupied.length / Math.max(1, wardBeds.length)} tone="info" hint={`${Math.round((occupied.length / Math.max(1, wardBeds.length)) * 100)}% full`} />
        <Stat weight="minor" label="Ready beds" value={wardBeds.filter((b) => b.status === "free").length} icon="check_circle" tone="ok" />
        <Stat info="NEWS" label="NEWS 5 or more" value={scores.filter((s) => s >= 5).length} icon="emergency" tone={scores.some((s) => s >= 5) ? "critical" : "ok"} />
        <Stat label="Your open tasks" value={mine.length} icon="checklist" tone={mine.length ? "warn" : "ok"} />
      </StatGrid>

      <div className="grid gap-5 2xl:grid-cols-[1fr_360px]">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {wardBeds.map((b) => {
            const e = encFor(b);
            const p = patient(e?.patient_id);
            if (!e || !p) {
              const s = BED_STYLE[b.status] ?? BED_STYLE.free;
              return (
                <div key={b.id} className="flex min-h-[132px] flex-col justify-between rounded-xl border border-dashed border-line bg-transparent p-3.5">
                  <span className="whitespace-nowrap font-mono text-[12px] font-semibold text-muted">{b.label}</span>
                  <span className={cx("flex items-center gap-1.5 text-[12px]", s.cls)}><Icon name={s.icon} size={16} /> {s.label}</span>
                </div>
              );
            }
            const score = news(e.vitals);
            const open = tasks.filter((t) => t.encounter_id === e.id && t.status !== "done").length;
            return (
              <button key={b.id} onClick={() => go("patient", p.id)}
                className={cx("animate-rise flex min-h-[132px] flex-col rounded-xl border bg-surface p-3.5 text-left shadow-card transition-all hover:-translate-y-px hover:shadow-float",
                  score >= 5 ? "border-critical-line" : "border-line")}>
                <div className="flex items-center justify-between">
                  <span className="whitespace-nowrap font-mono text-[12px] font-semibold text-ink-2">{b.label}</span>
                  <Pill tone={newsTone(score)}>NEWS {score}</Pill>
                </div>
                <p className="mt-2 truncate font-semibold">{p.full_name} <span className="font-normal text-muted">{age(p.date_of_birth)}{p.sex}</span></p>
                <p className="truncate text-[12px] text-muted">{e.chief_complaint}</p>
                <div className="mt-auto flex items-center justify-between pt-3 text-[11.5px] text-muted">
                  {p.allergies.length ? <span className="flex items-center gap-1 font-medium capitalize text-critical"><Icon name="warning" size={14} />{p.allergies[0].length <= 5 ? p.allergies[0].toUpperCase() : p.allergies[0]}</span> : <span>Day {Math.max(1, Math.round(minutesSince(e.arrived_at) / 1440))}</span>}
                  {open > 0 && <span className="flex items-center gap-1"><Icon name="checklist" size={14} />{open}</span>}
                </div>
              </button>
            );
          })}
        </div>

        <Card title="Due now" icon="alarm" bodyClass="px-2 pb-2" action={<Button size="sm" variant="ghost" onClick={() => go("tasks")}>All tasks</Button>}>
          {mine.length === 0 && <p className="px-2 py-4 text-muted">Nothing due. Nice.</p>}
          <ul>
            {mine.map((t) => (
              <li key={t.id} className="flex items-start gap-3 rounded-lg px-2 py-2.5">
                <Icon name={t.status === "in_progress" ? "progress_activity" : "radio_button_unchecked"} size={18} className="mt-px text-faint" />
                <span className="min-w-0 flex-1">
                  <span className="block">{t.title}</span>
                  <span className="text-[12px] text-muted">{patient(encounters.find((e) => e.id === t.encounter_id)?.patient_id)?.full_name ?? "Ward"}</span>
                </span>
                <TierBadge tier={t.tier} short />
              </li>
            ))}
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

// ---------------------------------------------------------------- handover (SBAR)
export function Handover() {
  const { encounters, patient, tasks, bed } = useHeal();
  const ward = encounters.filter((e) => e.department === "ward").sort((a, b) => (bed(a.bed_id)?.label ?? "").localeCompare(bed(b.bed_id)?.label ?? ""));
  const [sel, setSel] = useState<number | null>(null);
  const [copied, setCopied] = useState(false);
  const e = ward.find((x) => x.id === sel) ?? ward[0];
  if (!e) return <Empty icon="bed" title="No inpatients" />;
  const p = patient(e.patient_id)!;
  const open = tasks.filter((t) => t.encounter_id === e.id && t.status !== "done");
  const score = news(e.vitals);
  const v = e.vitals;
  const sbar = [
    ["S", "Situation", `${p.full_name}, ${age(p.date_of_birth)}${p.sex}, in ${bed(e.bed_id)?.label}. Admitted with ${e.chief_complaint?.toLowerCase()}, day ${Math.max(1, Math.round(minutesSince(e.arrived_at) / 1440))}.`],
    ["B", "Background", `${p.allergies.length ? `Allergic to ${p.allergies.join(", ")}.` : "No known drug allergies."} Weight ${p.weight_kg ?? "unknown"} kg, eGFR ${p.egfr ?? "unknown"}${(p.egfr ?? 99) < 30 ? " (renal dosing applies)" : ""}.`],
    ["A", "Assessment", `NEWS ${score}. HR ${v.hr ?? "–"}, BP ${v.sbp ?? "–"}/${v.dbp ?? "–"}, RR ${v.rr ?? "–"}, SpO₂ ${v.spo2 ?? "–"}%, temp ${v.temp ?? "–"}°C.`],
    ["R", "Recommendation", open.length ? `Outstanding: ${open.map((t) => t.title.toLowerCase()).join("; ")}.` : "No outstanding tasks. Continue routine observations."],
  ];

  return (
    <>
      <PageHeader eyebrow="Inpatient" title="Shift handover" info="SBAR" subtitle="SBAR drafted from the live record. Read it, then hand over in person." />
      <div className="grid gap-5 lg:grid-cols-[280px_1fr]">
        <Card bodyClass="p-2" className="self-start">
          {ward.map((x) => {
            const xp = patient(x.patient_id);
            return (
              <button key={x.id} onClick={() => { setSel(x.id); setCopied(false); }}
                className={cx("flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left", x.id === e.id ? "bg-primary-soft/70" : "hover:bg-canvas")}>
                <span className="w-11 font-mono text-[12px] text-muted">{bed(x.bed_id)?.label}</span>
                <span className="min-w-0 flex-1 truncate font-medium">{xp?.full_name}</span>
                <Pill tone={newsTone(news(x.vitals))}>{news(x.vitals)}</Pill>
              </button>
            );
          })}
        </Card>
        <Card>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <PatientBanner p={p} />
            <div className="flex items-center gap-2">
              <Pill tone="info" icon="description">Draft from record</Pill>
              <Button size="sm" icon={copied ? "check" : "content_copy"} onClick={() => {
                navigator.clipboard?.writeText(sbar.map(([, h, t]) => `${h}: ${t}`).join("\n")).then(() => setCopied(true)).catch(() => {});
              }}>{copied ? "Copied" : "Copy"}</Button>
            </div>
          </div>
          <div className="mt-5 space-y-4">
            {sbar.map(([k, h, t]) => (
              <div key={k} className="flex gap-4">
                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-primary-soft font-semibold text-primary">{k}</span>
                <div>
                  <p className="text-label font-semibold uppercase text-faint">{h}</p>
                  <p className="mt-0.5 text-[14px] leading-6 text-ink-2">{t}</p>
                </div>
              </div>
            ))}
          </div>
          {Object.keys(v).length > 0 && <div className="mt-6 border-t border-line pt-5"><VitalsGrid vitals={v} /></div>}
        </Card>
      </div>
    </>
  );
}

// ---------------------------------------------------------------- discharge readiness
export function Discharges() {
  const { encounters, tasks } = useHeal();
  const withPlan = encounters.filter((e) => e.department === "ward" && tasks.some((t) => t.encounter_id === e.id));
  return (
    <>
      <PageHeader eyebrow="Inpatient" title="Discharges" info="Discharge" subtitle="Each step unlocks when the one before it is done. The bed is released last." />
      {withPlan.length === 0 ? <Card><Empty icon="logout" title="No discharges planned" /></Card>
        : <div className="space-y-5">{withPlan.map((e) => <DischargePlan key={e.id} e={e} />)}</div>}
    </>
  );
}

function DischargePlan({ e }: { e: Encounter }) {
  const { tasks, patient, bed, role, persona, reload, go } = useHeal();
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<number | null>(null);
  const steps = tasks.filter((t) => t.encounter_id === e.id).sort((a, b) => a.id - b.id);
  const done = steps.filter((t) => t.status === "done").length;
  const pct = Math.round((done / steps.length) * 100);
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
            <p className="text-[12px] text-muted">{bed(e.bed_id)?.label} · {e.chief_complaint} · admitted {duration(minutesSince(e.arrived_at))} ago</p>
          </div>
        </button>
        <div className="flex items-center gap-4">
          <AllergyChip allergies={p.allergies} />
          <div className="w-44">
            <div className="flex justify-between text-[12px]"><span className="text-muted">Readiness</span><span className="font-semibold tnum">{done}/{steps.length}</span></div>
            <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-well"><div className="h-full rounded-full bg-primary transition-all" style={{ width: `${pct}%` }} /></div>
          </div>
        </div>
      </div>

      <ol className="mt-6 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        {steps.map((t, i) => {
          const state = t.status;
          return (
            <li key={t.id} className={cx("flex flex-col rounded-xl border p-3.5",
              state === "done" ? "border-ok-line bg-ok-bg/50" : state === "blocked" ? "border-dashed border-line-strong bg-canvas" : "border-primary-line bg-surface")}>
              <div className="flex items-center justify-between">
                <span className={cx("grid h-6 w-6 place-items-center rounded-full text-[11px] font-bold",
                  state === "done" ? "bg-ok text-white" : state === "blocked" ? "bg-well text-faint" : "bg-primary text-on-primary")}>
                  {state === "done" ? <Icon name="check" size={14} /> : state === "blocked" ? <Icon name="lock" size={13} /> : i + 1}
                </span>
                <TierBadge tier={t.tier} short />
              </div>
              <p className={cx("mt-2.5 font-medium", state === "blocked" && "text-muted")}>{t.title}</p>
              <p className="mt-0.5 flex items-center gap-1 text-[12px] text-muted">
                <Icon name={t.assigned_agent ? "smart_toy" : "person"} size={14} />
                {t.assigned_role ? ROLE_LABEL[t.assigned_role] : titleCase(t.assigned_agent ?? "")}
              </p>
              {state === "blocked" && <p className="mt-2 text-[11.5px] text-muted">After: {t.depends_on.map(title).join(", ")}</p>}
              <div className="mt-auto pt-3">
                {canAct(t) ? (
                  <Button size="sm" variant={state === "in_progress" ? "approve-soft" : "secondary"} icon={state === "in_progress" ? "check" : "play_arrow"} disabled={busy === t.id} onClick={() => move(t)} className="w-full">
                    {state === "in_progress" ? (t.assigned_agent ? "Confirm agent draft" : "Mark done") : "Start"}
                  </Button>
                ) : state === "done" ? (
                  <span className="text-[12px] font-medium text-ok">Done</span>
                ) : state !== "blocked" ? (
                  <span className="text-[12px] text-muted">Waiting for {t.assigned_role ? ROLE_LABEL[t.assigned_role] : "agent"}</span>
                ) : null}
              </div>
            </li>
          );
        })}
      </ol>
      {err && <div className="mt-3"><ErrorNote error={err} /></div>}
    </Card>
  );
}

// ---------------------------------------------------------------- bed board (hospital capacity)
const TILE: Record<string, string> = {
  occupied: "bg-surface border-line text-ink",
  free: "bg-ok-bg border-ok-line text-ok",
  cleaning: "bg-t1-bg border-t1-line text-t1",
  blocked: "bg-well border-line text-faint",
};

export function BedBoard() {
  const { beds, patient, encounters, go, tasks } = useHeal();
  const [filter, setFilter] = useState<string>("all");
  const [sel, setSel] = useState<number | null>(null);
  const wards = [...new Set(beds.map((b) => b.ward))];
  const count = (s: string) => beds.filter((b) => b.status === s).length;
  const occ = Math.round((count("occupied") / Math.max(1, beds.length)) * 100);
  const cur = beds.find((b) => b.id === sel);
  const p = patient(cur?.patient_id);
  const enc = p ? encounters.find((e) => e.patient_id === p.id && e.status !== "discharged") : undefined;
  const jobs = enc ? tasks.filter((t) => t.encounter_id === enc.id && t.status !== "done") : [];

  return (
    <>
      <PageHeader eyebrow="Patient flow" title="Bed board" info="Bed board" subtitle="Every bed in the hospital, live. Pick a bed to see who is in it and what is pending."
        actions={<Segmented value={filter} onChange={setFilter} options={[{ id: "all", label: "All" }, { id: "free", label: "Free" }, { id: "cleaning", label: "Cleaning" }, { id: "occupied", label: "Occupied" }]} />} />
      <StatGrid className="mb-5">
        <Stat weight="hero" info="Occupancy" label="Occupancy" ring={occ / 100} value={`${occ}%`} icon="donut_large" hint={`${count("occupied")} of ${beds.length} beds`} tone={occ > 90 ? "critical" : occ > 80 ? "warn" : undefined} />
        <Stat label="Ready now" value={count("free")} icon="check_circle" tone="ok" />
        <Stat label="Being cleaned" value={count("cleaning")} icon="mop" />
        <Stat weight="minor" label="Out of service" value={count("blocked")} icon="block" />
      </StatGrid>
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="space-y-3">
          {wards.map((w) => {
            const list = beds.filter((b) => b.ward === w);
            const shown = list.filter((b) => filter === "all" || b.status === filter);
            if (!shown.length) return null;
            const free = list.filter((b) => b.status === "free").length;
            return (
              <section key={w} className="rounded-card bg-surface p-3 shadow-card">
                <h2 className="mb-2 flex items-baseline gap-2 px-1 text-[13px] font-semibold">{w}<span className="font-normal text-muted">{free} of {list.length} free</span></h2>
                <div className="flex flex-wrap gap-1.5">
                  {shown.map((b) => {
                    const pt = patient(b.patient_id);
                    return (
                      <button key={b.id} onClick={() => setSel(sel === b.id ? null : b.id)} aria-pressed={sel === b.id}
                        title={`${b.label}: ${b.status}${pt ? `, ${pt.full_name}` : ""}`}
                        className={cx("fx-toggle flex h-9 items-center gap-1.5 rounded-[9px] border px-2 font-mono text-[11.5px] font-semibold transition-shadow", TILE[b.status],
                          sel === b.id && "ring-2 ring-primary ring-offset-1 ring-offset-surface")}>
                        {b.label}
                        {pt && <span className="grid h-5 w-5 place-items-center rounded-full bg-surface/70 font-sans text-[9.5px] text-ink-2">{pt.full_name.split(" ").map((x) => x[0]).slice(0, 2).join("")}</span>}
                      </button>
                    );
                  })}
                </div>
              </section>
            );
          })}
          <p className="flex flex-wrap gap-3 px-1 text-[11.5px] text-muted">
            {(["free", "occupied", "cleaning", "blocked"] as const).map((s) => <span key={s} className="flex items-center gap-1.5"><span className={cx("h-3 w-3 rounded-[4px] border", TILE[s])} />{s === "blocked" ? "out of service" : s}</span>)}
          </p>
        </div>
        <aside className="sticky top-2">
          {cur ? (
            <div className="rounded-card bg-surface p-4 shadow-card animate-rise">
              <div className="flex items-center gap-2">
                <span className={cx("rounded-[8px] border px-2 py-1 font-mono text-[13px] font-bold", TILE[cur.status])}>{cur.label}</span>
                <span className="min-w-0 flex-1 truncate text-[13px] text-muted">{cur.ward} · {cur.bed_type}</span>
                <button aria-label="Close" onClick={() => setSel(null)} className="grid h-7 w-7 place-items-center rounded-full text-faint hover:bg-well"><Icon name="close" size={16} /></button>
              </div>
              <p className="mt-3 text-[12px] font-semibold uppercase tracking-[0.06em] text-faint">{cur.status === "occupied" ? "In this bed" : "Status"}</p>
              {p ? (
                <>
                  <p className="mt-1 text-[16px] font-semibold">{p.full_name}</p>
                  <dl className="mt-2 grid grid-cols-[90px_1fr] gap-x-3 gap-y-1 text-[12.5px]">
                    <dt className="text-muted">MRN</dt><dd>{p.mrn}</dd>
                    <dt className="text-muted">Age, sex</dt><dd>{age(p.date_of_birth)} {p.sex}</dd>
                    <dt className="text-muted">Reason</dt><dd>{enc?.chief_complaint ?? "–"}</dd>
                    <dt className="text-muted">Allergies</dt><dd className={cx(p.allergies.length > 0 && "font-semibold text-critical")}>{p.allergies.join(", ") || "None recorded"}</dd>
                    <dt className="text-muted">Open jobs</dt><dd>{jobs.length ? jobs.map((j) => j.title).join("; ") : "None"}</dd>
                  </dl>
                  <Button size="sm" variant="primary" icon="person" className="mt-3" onClick={() => go("patient", p.id)}>Open patient</Button>
                </>
              ) : (
                <p className="mt-1 text-[14px]">{cur.status === "blocked" ? "Out of service" : cur.status === "free" ? "Free, ready for the next patient" : cur.status === "cleaning" ? "Being cleaned, ready once housekeeping finishes" : cur.status}</p>
              )}
            </div>
          ) : (
            <div className="grid h-40 place-items-center rounded-card border border-dashed border-line-strong text-center text-[13px] text-muted">
              <div><Icon name="touch_app" size={28} className="text-faint" /><p className="mt-1">Pick a bed to see its details</p></div>
            </div>
          )}
        </aside>
      </div>
    </>
  );
}
