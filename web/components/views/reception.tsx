"use client";
import { useState } from "react";
import { post } from "@/lib/api";
import { clock, duration, minutesSince } from "@/lib/format";
import { useHeal } from "@/lib/store";
import type { Encounter } from "@/lib/types";
import { PatientLine } from "../clinical";
import { Button, Card, cx, Empty, ErrorNote, Field, Icon, inputCls, PageHeader, Pill, Segmented, StatusPill, TierBadge, TriagePill } from "../ui";

const BLANK = { full_name: "", date_of_birth: "", sex: "F", weight_kg: "", allergies: "", phone: "", chief_complaint: "" };

export function FrontDesk() {
  const { reload, persona, patient, beds } = useHeal();
  const [f, setF] = useState(BLANK);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<Encounter | null>(null);
  const set = (k: keyof typeof BLANK) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });
  const valid = f.full_name.trim() && f.date_of_birth && f.chief_complaint.trim();

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setErr(null);
    try {
      const enc = await post<Encounter>("/api/patients", {
        ...f, weight_kg: f.weight_kg ? Number(f.weight_kg) : null, phone: f.phone || null,
        allergies: f.allergies.split(",").map((a) => a.trim()).filter(Boolean), registered_by: persona.name,
      });
      await reload();
      setDone(enc);
      setF(BLANK);
    } catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  }

  const ed = beds.filter((b) => b.ward.startsWith("ED"));
  const ward = beds.filter((b) => !b.ward.startsWith("ED"));
  const free = (list: typeof beds) => list.filter((b) => b.status === "free").length;

  return (
    <>
      <PageHeader eyebrow="Reception" title="Front desk" info="Front desk" subtitle="Register a walk-in. They join the triage queue straight away." />
      <div className="grid gap-5 xl:grid-cols-[1fr_400px]">
        <Card title="New registration" icon="person_add" action={<TierBadge tier="T1" />}>
          <form onSubmit={submit} className="space-y-5 pt-1">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Full name" className="sm:col-span-2"><input required value={f.full_name} onChange={set("full_name")} placeholder="As on IC or passport" className={inputCls} /></Field>
              <Field label="Date of birth"><input required type="date" value={f.date_of_birth} onChange={set("date_of_birth")} className={inputCls} /></Field>
              <Field label="Sex">
                <div className="flex h-9 rounded-lg bg-well p-0.5">
                  {[["F", "Female"], ["M", "Male"], ["X", "Other"]].map(([v, l]) => (
                    <button type="button" key={v} onClick={() => setF({ ...f, sex: v })}
                      className={cx("flex-1 rounded-md text-[12.5px] font-medium", f.sex === v ? "bg-surface text-ink shadow-card" : "text-muted")}>{l}</button>
                  ))}
                </div>
              </Field>
              <Field label="Weight" hint="kg"><input type="number" min="1" step="0.1" value={f.weight_kg} onChange={set("weight_kg")} className={inputCls} /></Field>
              <Field label="Phone"><input value={f.phone} onChange={set("phone")} placeholder="+60" className={inputCls} /></Field>
              <Field label="Known allergies" hint="comma separated" className="sm:col-span-2">
                <input value={f.allergies} onChange={set("allergies")} placeholder="e.g. penicillin, nsaid. Leave blank if none" className={inputCls} />
              </Field>
              <Field label="Reason for visit" className="sm:col-span-2">
                <textarea required rows={2} value={f.chief_complaint} onChange={set("chief_complaint")} placeholder="In the patient’s words" className={cx(inputCls, "h-auto py-2")} />
              </Field>
            </div>
            {err && <ErrorNote error={err} />}
            {done && (
              <p className="flex items-center gap-2 rounded-lg bg-ok-bg px-3 py-2 text-ok">
                <Icon name="check_circle" size={17} /> {patient(done.patient_id)?.full_name} is registered ({patient(done.patient_id)?.mrn}) and waiting for triage.
              </p>
            )}
            <div className="flex items-center justify-between border-t border-line pt-4">
              <p className="text-[12px] text-muted">Logged to the audit trail as {persona.name}.</p>
              <Button type="submit" variant="primary" icon="arrow_forward" disabled={!valid || busy}>{busy ? "Registering…" : "Register and queue"}</Button>
            </div>
          </form>
        </Card>

        <div className="space-y-5">
          <Card title="Capacity" icon="bed">
            <div className="grid grid-cols-2 gap-3">
              {[["Emergency", ed], ["Wards", ward]].map(([label, list]) => (
                <div key={label as string} className="rounded-lg bg-canvas p-3">
                  <p className="text-[12px] text-muted">{label as string}</p>
                  <p className="mt-1 text-[20px] font-semibold tnum">{free(list as typeof beds)}<span className="text-[13px] font-normal text-muted"> / {(list as typeof beds).length} free</span></p>
                  <div className="mt-2 h-1 overflow-hidden rounded-full bg-line">
                    <div className="h-full rounded-full bg-primary" style={{ width: `${100 - (free(list as typeof beds) / (list as typeof beds).length) * 100}%` }} />
                  </div>
                </div>
              ))}
            </div>
          </Card>
          <ArrivalsCard limit={6} />
        </div>
      </div>
    </>
  );
}

function ArrivalsCard({ limit }: { limit?: number }) {
  const { encounters, patient, go } = useHeal();
  const list = encounters.filter((e) => e.department === "ed").sort((a, b) => +new Date(b.arrived_at) - +new Date(a.arrived_at));
  return (
    <Card title="Today’s arrivals" icon="schedule" bodyClass="px-2 pb-2" action={limit && list.length > limit ? <Button size="sm" variant="ghost" onClick={() => go("arrivals")}>All {list.length}</Button> : undefined}>
      <ul>
        {list.slice(0, limit).map((e) => (
          <li key={e.id} className="flex items-center gap-3 rounded-lg px-2 py-2 hover:bg-canvas">
            <span className="w-11 text-[12px] text-muted tnum">{clock(e.arrived_at)}</span>
            <div className="min-w-0 flex-1"><PatientLine p={patient(e.patient_id)} sub={e.chief_complaint} size="sm" /></div>
            <TriagePill level={e.triage_level} />
          </li>
        ))}
      </ul>
    </Card>
  );
}

export function Arrivals() {
  const { encounters, patient } = useHeal();
  const [f, setF] = useState<"all" | "waiting" | "in_treatment">("all");
  const list = encounters.filter((e) => e.department === "ed" && (f === "all" || e.status === f)).sort((a, b) => +new Date(b.arrived_at) - +new Date(a.arrived_at));
  return (
    <>
      <PageHeader eyebrow="Reception" title="Arrivals" info="Arrivals" subtitle="Everyone who came through the front door today."
        actions={<Segmented value={f} onChange={setF} options={[{ id: "all", label: "All" }, { id: "waiting", label: "Waiting" }, { id: "in_treatment", label: "In ED" }]} />} />
      <Card bodyClass="">
        {list.length === 0 ? <Empty icon="door_open" title="No arrivals" /> : (
          <ul className="divide-y divide-line">
            {list.map((e) => (
              <li key={e.id} className="flex flex-wrap items-center gap-4 px-4 py-3">
                <span className="w-12 text-muted tnum">{clock(e.arrived_at)}</span>
                <div className="min-w-48 flex-1"><PatientLine p={patient(e.patient_id)} sub={e.chief_complaint} /></div>
                <span className="text-[12px] text-muted tnum">{duration(minutesSince(e.arrived_at))}</span>
                <TriagePill level={e.triage_level} />
                <StatusPill status={e.status} />
              </li>
            ))}
          </ul>
        )}
      </Card>
      <p className="mt-3 flex items-center gap-2 text-[12px] text-muted"><Pill tone="neutral">Tip</Pill> Click a name to open the patient record.</p>
    </>
  );
}
