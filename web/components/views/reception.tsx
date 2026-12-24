"use client";
import { useState } from "react";
import { post } from "@/lib/api";
import { clock, duration, minutesSince } from "@/lib/format";
import { useHeal } from "@/lib/store";
import { DEPARTMENT_LABEL } from "@/lib/roles";
import { useApi } from "@/lib/useApi";
import type { Encounter, StayForms, StepField } from "@/lib/types";
import { ChoiceForm } from "../stay";
import { Control, type Answers } from "./steps";
import { PatientLine } from "../clinical";
import { Button, Card, cx, Empty, ErrorNote, Field, Icon, inputCls, PageHeader, Pill, Segmented, StatusPill, TriagePill } from "../ui";

const BLANK = { full_name: "", date_of_birth: "", sex: "F", weight_kg: "", allergies: "", phone: "", chief_complaint: "" };
// Staff pick the kind of visit and where the patient goes; ED is only the most common answer, not a fixed one.
const VISITS: { id: string; label: string; dept: string; hint: string }[] = [
  { id: "ED", label: "Emergency", dept: "ed", hint: "Joins the triage queue" },
  { id: "Outpatient", label: "Clinic", dept: "opd", hint: "Waits for the clinic" },
  { id: "Inpatient", label: "Admission", dept: "ward", hint: "Admitted to a ward" },
  { id: "Day case", label: "Day case", dept: "ot", hint: "Day surgery or procedure" },
  { id: "Maternity", label: "Maternity", dept: "obgyn", hint: "Labour ward or antenatal" },
];
const DEPTS = ["ed", "opd", "ward", "icu", "ot", "obgyn", "paediatrics", "medicine", "surgery", "orthopaedics", "psychiatry", "dialysis", "radiology"];
// "Nobody asked" and "asked, none" are different facts, so both are real answers here and one of them must be
// picked. An empty list can no longer mean either. "No known allergies" is sent on as allergies_confirmed.
const NONE = "No known allergies";
const NOT_ASKED = "Not asked yet";
const ALLERGY_ONLY = [NONE, NOT_ASKED];
const ALLERGY_FIELD: StepField = { name: "allergies", label: "Known allergies", type: "multi", required: true, unit: null, min: null, max: null, chips: [], prefill: null,
  options: [NONE, NOT_ASKED, "Penicillin", "Cephalosporin", "NSAID", "Sulfa", "Codeine or opioid", "Latex", "Iodine contrast", "Egg", "Peanut", "Seafood"],
  exclusive: NONE, other: true };
const FRONT_DESK = ["ic_or_passport_number", "next_of_kin", "next_of_kin_phone", "relationship", "payer", "insurance_or_panel_number", "preferred_language"];

export function FrontDesk() {
  const { reload, persona, patient, beds } = useHeal();
  const [f, setF] = useState(BLANK);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<Encounter | null>(null);
  const [visit, setVisit] = useState("ED");
  const [dept, setDept] = useState("ed");
  const [allergies, setAllergies] = useState<string[]>([]);
  const [prof, setProf] = useState<Answers>({});
  const { data: forms } = useApi<StayForms>("/api/stay/forms");
  const set = (k: keyof typeof BLANK) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });
  const valid = f.full_name.trim() && f.date_of_birth && f.chief_complaint.trim() && allergies.length > 0;

  /** "No known allergies" and "Not asked yet" each stand alone; naming an allergy drops both. */
  function pickAllergies(v: string | string[] | undefined) {
    const next = Array.isArray(v) ? v : [];
    const chose = next.find((x) => ALLERGY_ONLY.includes(x) && !allergies.includes(x));
    setAllergies(chose ? [chose] : next.filter((x) => !ALLERGY_ONLY.includes(x)));
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setErr(null);
    try {
      const enc = await post<Encounter>("/api/patients", {
        ...f, weight_kg: f.weight_kg ? Number(f.weight_kg) : null, phone: f.phone || null,
        allergies: allergies.filter((a) => !ALLERGY_ONLY.includes(a)), allergies_confirmed: allergies.includes(NONE),
        registered_by: persona.name, visit_type: visit, department: dept, profile: prof,
      });
      await reload();
      setDone(enc);
      setF(BLANK); setAllergies([]); setProf({}); setVisit("ED"); setDept("ed");
    } catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  }

  const ed = beds.filter((b) => b.ward.startsWith("ED"));
  const ward = beds.filter((b) => !b.ward.startsWith("ED"));
  const free = (list: typeof beds) => list.filter((b) => b.status === "free").length;

  return (
    <>
      <PageHeader eyebrow="Reception" title="Front desk" info="Front desk" subtitle="Register a patient for the emergency department, a clinic, an admission, a day case or maternity." />
      <div className="grid gap-5 @4xl/page:grid-golden">
        <Card title="New registration" icon="person_add">
          <form onSubmit={submit} className="space-y-5 pt-1">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Full name" className="sm:col-span-2"><input required value={f.full_name} onChange={set("full_name")} placeholder="As on IC or passport" className={inputCls} /></Field>
              <Field label="Date of birth"><input required type="date" value={f.date_of_birth} onChange={set("date_of_birth")} className={inputCls} /></Field>
              <Field label="Sex">
                <div className="flex h-9 rounded-lg bg-well p-0.5">
                  {[["F", "Female"], ["M", "Male"], ["X", "Other"]].map(([v, l]) => (
                    <button type="button" key={v} onClick={() => setF({ ...f, sex: v })}
                      className={cx("flex-1 rounded-md text-body font-medium", f.sex === v ? "bg-surface text-ink shadow-card" : "text-muted")}>{l}</button>
                  ))}
                </div>
              </Field>
              <Field label="Weight" hint="kg"><input type="number" min="1" step="0.1" value={f.weight_kg} onChange={set("weight_kg")} className={inputCls} /></Field>
              <Field label="Phone"><input value={f.phone} onChange={set("phone")} placeholder="+60" className={inputCls} /></Field>
              <div className="sm:col-span-2">
                <p className="mb-1.5 text-caption font-medium text-ink-2">Known allergies <span className="text-critical">·</span> <span className="text-muted">must be answered</span></p>
                <Control f={ALLERGY_FIELD} bare focus={false} value={allergies} onChange={pickAllergies} onPicked={() => {}} />
                <p className={cx("mt-1.5 text-caption", allergies.length ? "text-muted" : "font-medium text-t2")}>
                  {allergies.includes(NOT_ASKED)
                    ? "Saved as not asked. Every screen will say the allergies are not confirmed until someone asks."
                    : allergies.includes(NONE)
                      ? "Saved as asked and none, with your name and the time."
                      : allergies.length
                        ? "Add every allergy the patient names. Type one in if it is not on the list."
                        : "Pick the allergies, or “No known allergies”, or “Not asked yet”. Leaving it blank would read as no allergies."}
                </p>
              </div>
              <div className="sm:col-span-2">
                <p className="mb-1.5 text-caption font-medium text-ink-2">Kind of visit</p>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                  {VISITS.map((v) => (
                    <button type="button" key={v.id} aria-pressed={visit === v.id} onClick={() => { setVisit(v.id); setDept(v.dept); }}
                      className={cx("fx-toggle rounded-[12px] border px-3 py-2 text-left", visit === v.id ? "border-primary bg-primary-soft text-primary" : "border-line bg-surface hover:border-line-strong")}>
                      <span className="block text-body font-semibold">{v.label}</span><span className="block text-caption text-muted">{v.hint}</span>
                    </button>
                  ))}
                </div>
              </div>
              <Field label="Department" className="sm:col-span-2">
                <select value={dept} onChange={(e) => setDept(e.target.value)} className={inputCls}>
                  {[...new Set([dept, ...DEPTS])].map((d) => <option key={d} value={d}>{DEPARTMENT_LABEL[d] ?? d}</option>)}
                </select>
              </Field>
              <Field label="Reason for visit" className="sm:col-span-2">
                <textarea required rows={2} value={f.chief_complaint} onChange={set("chief_complaint")} placeholder="In the patient’s words" className={cx(inputCls, "h-auto py-2")} />
              </Field>
            </div>
            {forms && (
              <details className="rounded-[12px] border border-line p-3">
                <summary className="cursor-pointer text-body font-semibold">ID, next of kin and payer <span className="font-normal text-muted">(optional now, can be added later)</span></summary>
                <div className="mt-3"><ChoiceForm fields={forms.profile.filter((x) => FRONT_DESK.includes(x.name))} answers={prof} onChange={setProf} /></div>
              </details>
            )}
            {err && <ErrorNote error={err} />}
            {done && (
              <p className="flex items-center gap-2 rounded-lg bg-ok-bg px-3 py-2 text-ok">
                <Icon name="check_circle" size={17} /> {patient(done.patient_id)?.full_name} is registered ({patient(done.patient_id)?.mrn}){done.encounter_type === "ED" ? " and waiting for triage" : ` for ${DEPARTMENT_LABEL[done.department] ?? done.department}`}.
              </p>
            )}
            <div className="flex items-center justify-between border-t border-line pt-4">
              <p className="text-caption text-muted">Logged to the audit trail as {persona.name}.</p>
              <Button type="submit" variant="primary" icon="arrow_forward" disabled={!valid || busy}>{busy ? "Registering…" : "Register and queue"}</Button>
            </div>
          </form>
        </Card>

        <div className="space-y-5">
          <Card title="Capacity" icon="bed">
            <div className="grid grid-cols-2 gap-3">
              {[["Emergency", ed], ["Wards", ward]].map(([label, list]) => (
                <div key={label as string} className="rounded-lg bg-canvas p-3">
                  <p className="text-caption text-muted">{label as string}</p>
                  <p className="mt-1 text-heading font-semibold tnum">{free(list as typeof beds)}<span className="text-body font-normal text-muted"> / {(list as typeof beds).length} free</span></p>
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
            <span className="w-11 text-caption text-muted tnum">{clock(e.arrived_at)}</span>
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
                <span className="text-caption text-muted tnum">{duration(minutesSince(e.arrived_at))}</span>
                <TriagePill level={e.triage_level} />
                <StatusPill status={e.status} />
              </li>
            ))}
          </ul>
        )}
      </Card>
      <p className="mt-3 flex items-center gap-2 text-caption text-muted"><Pill tone="neutral">Tip</Pill> Click a name to open the patient record.</p>
    </>
  );
}
