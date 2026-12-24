"use client";
// The emergency doctor's first page: one patient at a time as a picture, with what needs a signature beside them.
import { useState } from "react";
import { age, edWait, ED_TARGET_MIN, minutesSince } from "@/lib/format";
import { useHeal } from "@/lib/store";
import type { Encounter, Patient } from "@/lib/types";
import { useApi } from "@/lib/useApi";
import { VITAL, type VitalSet } from "@/lib/vitals";
import { BodyStage, readsOf, type Organ } from "../body";
import { FlowLines, StackBar, VitalGraph } from "../charts";
import { ApprovalCard, describeApproval } from "../clinical";
import { AllergyTag, GeneChips, genesFor, hash, openOnClinical, useGeneAlerts } from "../genes";
import { usePulse } from "./admin-home";
import { Avatar, Button, Card, cx, Empty, Icon, PageHeader, Skeleton, StatusPill, TRIAGE_NAME, TriagePill } from "../ui";

/** Every set of vitals recorded for this visit, asked again only when the latest set changes. */
export function useVitalHistory(enc?: Encounter) {
  return useApi<VitalSet[]>(enc ? `/api/encounters/${enc.id}/vitals?t=${hash(JSON.stringify(enc.vitals))}` : null).data ?? [];
}

export function PhysicianOverview() {
  const { encounters, pending, patient, go, bed } = useHeal();
  const genes = useGeneAlerts();
  const pulse = usePulse();
  const ed = encounters.filter((e) => e.department === "ed").sort((a, b) => (a.triage_level ?? 9) - (b.triage_level ?? 9) || +new Date(a.arrived_at) - +new Date(b.arrived_at));
  const [picked, setPicked] = useState<number | null>(null);
  const [organ, setOrgan] = useState<Organ>("all");
  // One tab per patient with something to sign. Blocked medicines first: they are the ones that can hurt somebody.
  const unsafe = (a: (typeof pending)[number]) => Boolean(a.payload.contraindicated || a.safety?.blocked);
  const queue = [...new Set([...pending].sort((a, b) => Number(unsafe(b)) - Number(unsafe(a))).map((a) => a.patient_id).filter((x): x is number => x != null))];
  const id = picked ?? queue[0] ?? ed[0]?.patient_id;
  const p = patient(id);
  const enc = encounters.find((e) => e.patient_id === id && e.status !== "discharged");
  const mine = pending.filter((a) => a.patient_id === id);
  const show = (pid: number) => { setPicked(pid); setOrgan("all"); };

  return (
    <>
      <PageHeader eyebrow="Emergency department" title={pending.length ? `${pending.length} to sign` : "Nothing to sign"} info="Sign-off"
        help="Your agents drafted these. Nothing clinical happens until you sign."
        actions={pending.length > 0 ? <Button size="sm" variant="ghost" onClick={() => go("approvals")}>Open queue <Icon name="arrow_forward" size={15} /></Button> : undefined} />

      {queue.length > 0 && (
        <ul aria-label="Patients with something to sign" className="mb-4 flex gap-2.5 overflow-x-auto px-0.5 pt-0.5 pb-2 scrollbar-none">
          {queue.map((pid) => {
            const pt = patient(pid), its = pending.filter((a) => a.patient_id === pid), bad = its.some(unsafe);
            return (
              <li key={pid} className="shrink-0">
                <button onClick={() => show(pid)} aria-pressed={pid === id}
                  className={cx("fx-toggle flex items-center gap-2.5 rounded-full py-1.5 pr-4 pl-1.5 text-left shadow-card", bad ? "bg-critical-bg" : "bg-surface", pid === id && "ring-2 ring-primary")}>
                  <Avatar name={pt?.full_name ?? "?"} size={36} />
                  <span>
                    <span className="block text-body font-semibold">{pt?.full_name}</span>
                    <span className={cx("flex items-center gap-1 text-caption", bad ? "font-semibold text-critical" : "text-muted")}>
                      <Icon name={bad ? "block" : describeApproval(its[0]).icon} size={14} />{bad ? "Unsafe medicine" : describeApproval(its[0]).kind}{its.length > 1 && ` +${its.length - 1}`}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {p ? <Focus key={p.id} p={p} enc={enc} organ={organ} onOrgan={setOrgan} mine={mine} place={bed(enc?.bed_id)?.label ?? (enc ? "Waiting room" : "Not in hospital")} />
        : <Card><Empty title="No patients in emergency">New arrivals appear here.</Empty></Card>}

      <div className="mt-5 grid items-start gap-5 @5xl/page:grid-golden">
        <Card title="Your patients" help="The bar is how long they have been here, against the 4-hour target. Pick a row to see them above." bodyClass="px-2 pb-2"
          action={<Button size="sm" variant="ghost" onClick={() => go("ed-board")}>Board</Button>}>
          <ul>
            {ed.map((e) => {
              const m = minutesSince(e.arrived_at), w = edWait(m), pt = patient(e.patient_id);
              return (
                <li key={e.id} className={cx("flex items-center gap-1 rounded-[12px]", e.patient_id === id ? "bg-primary-soft" : "hover:bg-well")}>
                  <button onClick={() => { show(e.patient_id); document.getElementById("main")?.scrollTo({ top: 0, behavior: "smooth" }); }} aria-pressed={e.patient_id === id}
                    className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1.5 px-2 py-2 text-left">
                    <TriagePill level={e.triage_level} />
                    <Avatar name={pt?.full_name ?? "?"} size={32} />
                    <span className="min-w-0 flex-1 basis-[10rem]">
                      <span className="block truncate font-medium">{pt?.full_name}</span>
                      <span className="block truncate text-caption text-muted">{e.chief_complaint}</span>
                    </span>
                    <GeneChips items={genesFor(genes, e.patient_id)} />
                    <span className="w-28 shrink-0">
                      <span className={cx("block text-caption tnum", w.over ? "font-semibold text-critical" : "text-muted")}>{w.text}{w.note && ` · ${w.note}`}</span>
                      <span aria-hidden className="relative mt-1 block h-2 overflow-hidden rounded-full" style={{ background: "var(--v-track)" }}>
                        <span className="grow-x absolute inset-y-0 left-0 rounded-full" style={{ width: `${Math.min(100, (m / (ED_TARGET_MIN * 2)) * 100)}%`, background: w.over ? "var(--c-critical)" : "var(--v-a)" }} />
                        <span className="absolute inset-y-0 left-1/2 w-0.5 bg-surface" />
                      </span>
                    </span>
                    <span className="hidden w-24 shrink-0 text-right @xl/page:block"><StatusPill status={e.status} /></span>
                  </button>
                  <button aria-label={`Open ${pt?.full_name}`} title="Open record" onClick={() => go("patient", e.patient_id)} className="fx-icon mr-1 grid h-9 w-9 coarse:h-11 coarse:w-11 shrink-0 place-items-center rounded-full text-faint hover:bg-surface hover:text-primary"><Icon name="chevron_right" size={20} /></button>
                </li>
              );
            })}
          </ul>
        </Card>
        <div className="space-y-5">
        <Card title="Emergency now" subtitle={`${ed.length} patients`}>
          <StackBar label="By triage level" height={36} parts={[
            ...[1, 2, 3, 4, 5].map((l) => ({ label: TRIAGE_NAME[l], value: ed.filter((e) => e.triage_level === l).length, color: `var(--color-triage-${l})` })).filter((x) => x.value),
            { label: "Not triaged", value: ed.filter((e) => !e.triage_level).length, hatch: true }]} />
        </Card>
        <Card title="Patient flow" help="People who arrived at and left the hospital, hour by hour.">
          {pulse ? <FlowLines a={pulse.arrivals} b={pulse.discharges} from={pulse.from} names={["Arrived", "Went home"]} /> : <Skeleton className="h-36" />}
        </Card>
        </div>
      </div>
    </>
  );
}

function Focus({ p, enc, organ, onOrgan, mine, place }: { p: Patient; enc?: Encounter; organ: Organ; onOrgan: (o: Organ) => void; mine: ReturnType<typeof useHeal>["pending"]; place: string }) {
  const { go } = useHeal();
  const history = useVitalHistory(enc);
  const genes = genesFor(useGeneAlerts(), p.id);
  const reads = readsOf(organ);
  const has = enc && Object.keys(enc.vitals).length > 0;
  return (
    <div className="grid items-start gap-5 @4xl/page:grid-cols-[minmax(0,1fr)_minmax(0,1.12fr)]">
      <BodyStage p={p} enc={enc} organ={organ} onOrgan={onOrgan}
        title={<><p className="text-caption font-semibold uppercase tracking-[0.06em] text-primary">Now showing</p>
          <h2 className="text-heading font-bold tracking-[-0.02em]">{p.full_name}</h2><p className="text-body text-ink-2">{enc?.chief_complaint ?? "Reason not recorded"}</p></>}>
        <Button size="sm" onClick={() => { openOnClinical(p.id); go("patient", p.id); }} icon="prescriptions">Prescribe</Button>
      </BodyStage>
      <div className="min-w-0 space-y-4">
        <section className="rounded-card bg-primary p-4 text-on-primary shadow-card animate-rise">
          <div className="flex items-center gap-3">
            <Avatar name={p.full_name} size={46} />
            <div className="min-w-0 flex-1">
              <p className="truncate text-title font-bold">{p.full_name}</p>
              <p className="text-caption">{p.mrn} · {age(p.date_of_birth)} · {p.sex === "F" ? "Female" : p.sex === "M" ? "Male" : "Other"} · {place}</p>
            </div>
            <button onClick={() => go("patient", p.id)} className="fx-soft shrink-0 rounded-full bg-on-primary px-3.5 py-1.5 coarse:min-h-11 text-caption font-semibold text-primary">Open record</button>
          </div>
          <div className="paper mt-3 flex flex-wrap items-center gap-1.5 rounded-[12px] bg-surface px-2.5 py-2">
            <AllergyTag p={p} />{enc && <TriagePill level={enc.triage_level} withLabel />}<GeneChips items={genes} />
          </div>
        </section>
        {mine.map((a) => <ApprovalCard key={a.id} a={a} compact />)}
      </div>
      <div className="@4xl/page:col-span-2">
        {has ? (
          <div className="grid grid-cols-2 gap-3 @4xl/page:grid-cols-4">
            {VITAL.filter((s) => (reads.length ? reads.includes(s.key) : ["sbp", "hr", "spo2", "temp"].includes(s.key))).map((s) => <VitalGraph key={s.key} spec={s} vitals={enc.vitals} history={history} />)}
          </div>
        ) : <Card><p className="flex items-center gap-2 text-muted"><Icon name="monitor_heart" size={20} />No vitals recorded yet</p></Card>}
      </div>
    </div>
  );
}
