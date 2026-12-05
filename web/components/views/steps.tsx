"use client";
// Step-by-step forms for paperwork and requests. Hospital work is procedural, so each document is walked through its
// known steps with the control that fits each one: pick one, tick several, a checklist, a number with its unit, a time.
// Picking the patient fills what the record already knows (allergies, complaint, vitals, weight, ward). Nothing is
// guessed by a model: the answers go into the document word for word, and a person still signs it.
import { useEffect, useMemo, useRef, useState } from "react";
import { post } from "@/lib/api";
import { approverText } from "@/lib/roles";
import { useHeal } from "@/lib/store";
import type { AgentTool, AssistantFeature, Note, StepField } from "@/lib/types";
import { NoteSheet } from "../notes";
import { Sheet } from "../overlay";
import { encounterOptions, Picker } from "../picker";
import { Button, cx, ErrorNote, Icon, inputCls, Segmented } from "../ui";
import { Result } from "./agent";

type Val = string | string[] | undefined;
type Answers = Record<string, Val>;

const ALLERGY_MATCH: [RegExp, string][] = [[/penicillin/i, "Penicillin"], [/cephalo/i, "Cephalosporin"], [/nsaid|ibuprofen|aspirin/i, "NSAID"],
  [/sulfa|sulph/i, "Sulfa"], [/codeine|opioid|morphine/i, "Codeine or opioid"], [/latex/i, "Latex"], [/contrast|iodine/i, "Iodine contrast"],
  [/egg/i, "Egg"], [/peanut/i, "Peanut"]];

const pad = (n: number) => String(n).padStart(2, "0");
const nowTime = () => { const d = new Date(); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const today = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };

function filled(f: StepField, v: Val) {
  return Array.isArray(v) ? v.length > 0 : v !== undefined && String(v).trim() !== "";
}

function show(f: StepField, v: Val): string {
  if (!filled(f, v)) return "";
  if (Array.isArray(v)) return f.type === "checklist" ? `${v.length} of ${f.options.length} done` : v.join(", ");
  return f.unit ? `${v} ${f.unit}` : f.type === "scale" && f.max != null ? `${v} / ${f.max}` : String(v);
}

/** What the record already knows, for the steps that ask for it. */
function useRecordFill() {
  const h = useHeal();
  return (steps: StepField[], encounterId: string): Answers => {
    const out: Answers = {};
    const enc = h.encounters.find((e) => String(e.id) === encounterId);
    const p = enc ? h.patient(enc.patient_id) : undefined;
    const bed = enc ? h.bed(enc.bed_id) : undefined;
    for (const f of steps) {
      if (!f.prefill) continue;
      let v: Val;
      if (f.prefill === "now") v = nowTime();
      else if (f.prefill === "today") v = today();
      else if (!enc || !p) continue;
      else if (f.prefill === "allergies") {
        const hits = [...new Set(p.allergies.map((a) => ALLERGY_MATCH.find(([re]) => re.test(a))?.[1]).filter(Boolean) as string[])];
        v = hits.length ? hits.filter((x) => f.options.includes(x)) : f.options.includes("No known allergies") ? ["No known allergies"] : undefined;
      } else if (f.prefill === "complaint") v = enc.chief_complaint ?? undefined;
      else if (f.prefill === "vitals") {
        const vt = enc.vitals ?? {};
        const parts = [vt.hr && `HR ${vt.hr}`, vt.sbp && `BP ${vt.sbp}/${vt.dbp ?? "?"}`, vt.rr && `RR ${vt.rr}`, vt.spo2 && `SpO2 ${vt.spo2}%`, vt.temp && `T ${vt.temp}°C`].filter(Boolean);
        v = parts.length ? parts.join(", ") : undefined;
      } else if (f.prefill === "weight") v = p.weight_kg != null ? String(p.weight_kg) : undefined;
      else if (f.prefill === "patient") v = `${p.full_name} (${p.mrn})`;
      else if (f.prefill === "ward") v = bed && f.options.includes(bed.ward) ? bed.ward : f.type === "text" ? bed?.ward : undefined;
      else if (f.prefill === "bed") v = bed ? `${bed.ward} ${bed.label}` : undefined;
      if (v !== undefined && (!Array.isArray(v) || v.length)) out[f.name] = v;
    }
    return out;
  };
}

// ---------------------------------------------------------------- one control
export function Control({ f, value, onChange, onPicked }: { f: StepField; value: Val; onChange: (v: Val) => void; onPicked: () => void }) {
  const list = Array.isArray(value) ? value : [];
  const chip = (on: boolean) => cx("fx-toggle min-h-10 rounded-[12px] border px-3.5 py-2 text-left text-[13.5px] font-medium transition-colors",
    on ? "border-primary bg-primary/12 text-ink" : "border-line bg-surface text-ink-2 hover:border-line-strong hover:text-ink");
  if (f.type === "choice") {
    return (
      <div className={cx("grid gap-2", f.options.length <= 3 ? "grid-cols-3" : "sm:grid-cols-2")}>
        {f.options.map((o) => (
          <button key={o} type="button" aria-pressed={value === o} className={chip(value === o)}
            onClick={() => { onChange(value === o ? undefined : o); if (value !== o) onPicked(); }}>
            <span className="flex items-center gap-2">{value === o && <Icon name="check" size={16} className="text-primary" />}{o}</span>
          </button>
        ))}
      </div>
    );
  }
  if (f.type === "multi") {
    const toggle = (o: string) => {
      if (list.includes(o)) return onChange(list.filter((x) => x !== o));
      if (f.exclusive && o === f.exclusive) return onChange([o]);
      return onChange([...list.filter((x) => x !== f.exclusive), o]);
    };
    return (
      <div className="flex flex-wrap gap-2">
        {f.options.map((o) => (
          <button key={o} type="button" aria-pressed={list.includes(o)} onClick={() => toggle(o)} className={cx(chip(list.includes(o)), "rounded-full py-1.5")}>
            <span className="flex items-center gap-1.5">{list.includes(o) ? <Icon name="check_circle" size={16} fill className="text-primary" /> : <Icon name="add" size={16} className="text-faint" />}{o}</span>
          </button>
        ))}
      </div>
    );
  }
  if (f.type === "checklist") {
    const all = list.length === f.options.length;
    return (
      <div className="overflow-hidden rounded-[14px] border border-line bg-surface">
        {f.options.map((o, i) => {
          const on = list.includes(o);
          return (
            <button key={o} type="button" role="checkbox" aria-checked={on} onClick={() => onChange(on ? list.filter((x) => x !== o) : [...list, o])}
              className={cx("flex w-full items-center gap-3 px-3.5 py-2.5 text-left text-[13.5px] transition-colors hover:bg-canvas", i > 0 && "border-t border-line/70")}>
              <span className={cx("grid h-5 w-5 shrink-0 place-items-center rounded-[6px] border-2 transition-colors", on ? "border-primary bg-primary text-on-primary" : "border-line-strong")}>
                {on && <Icon name="check" size={14} />}
              </span>
              <span className={cx(on ? "text-ink" : "text-ink-2")}>{o}</span>
            </button>
          );
        })}
        <button type="button" onClick={() => onChange(all ? [] : [...f.options])} className="w-full border-t border-line/70 px-3.5 py-2 text-left text-[12.5px] font-semibold text-primary hover:bg-canvas">
          {all ? "Clear all" : "Tick all"}
        </button>
      </div>
    );
  }
  if (f.type === "scale") {
    const lo = f.min ?? 0, hi = f.max ?? 10;
    return (
      <div className="flex flex-wrap gap-1.5">
        {Array.from({ length: hi - lo + 1 }, (_, i) => String(lo + i)).map((n) => (
          <button key={n} type="button" aria-pressed={value === n} onClick={() => { onChange(n); onPicked(); }}
            className={cx("fx-toggle grid h-11 w-11 place-items-center rounded-[12px] border text-[15px] font-semibold tnum",
              value === n ? "border-primary bg-primary text-on-primary" : "border-line bg-surface hover:border-line-strong")}>{n}</button>
        ))}
      </div>
    );
  }
  if (f.type === "number") {
    const step = (d: number) => {
      const cur = Number(value ?? f.min ?? 0) || 0;
      const next = Math.min(f.max ?? Infinity, Math.max(f.min ?? -Infinity, cur + d));
      onChange(String(Math.round(next * 100) / 100));
    };
    return (
      <div className="flex items-center gap-2">
        <button type="button" aria-label="Less" onClick={() => step(-1)} className="fx-icon grid h-11 w-11 place-items-center rounded-[12px] bg-well text-ink-2 hover:text-ink"><Icon name="remove" size={20} /></button>
        <label className="flex h-11 w-40 items-center rounded-[12px] border border-line bg-surface px-3 focus-within:border-primary">
          <input autoFocus inputMode="decimal" value={(value as string) ?? ""} onChange={(e) => onChange(e.target.value.replace(/[^\d.\-]/g, ""))}
            className="min-w-0 flex-1 bg-transparent text-[17px] font-semibold tnum outline-none" placeholder={f.min != null ? `${f.min}–${f.max}` : ""} />
          {f.unit && <span className="text-[13px] text-muted">{f.unit}</span>}
        </label>
        <button type="button" aria-label="More" onClick={() => step(1)} className="fx-icon grid h-11 w-11 place-items-center rounded-[12px] bg-well text-ink-2 hover:text-ink"><Icon name="add" size={20} /></button>
      </div>
    );
  }
  if (f.type === "time" || f.type === "date") {
    return (
      <div className="flex items-center gap-2">
        <input type={f.type} value={(value as string) ?? ""} onChange={(e) => onChange(e.target.value)} className={cx(inputCls, "h-11 w-48 text-[15px]")} />
        <Button size="sm" onClick={() => onChange(f.type === "time" ? nowTime() : today())}>{f.type === "time" ? "Now" : "Today"}</Button>
      </div>
    );
  }
  if (f.type === "long") {
    const add = (c: string) => onChange(((value as string) ?? "").trim() ? `${String(value).trim().replace(/[.;]?$/, ".")} ${c}.` : `${c}.`);
    return (
      <div className="space-y-2">
        {f.chips.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {f.chips.map((c) => <button key={c} type="button" onClick={() => add(c)} className="fx-soft rounded-full bg-well px-2.5 py-1 text-[12px] font-medium text-ink-2 hover:text-primary">+ {c}</button>)}
          </div>
        )}
        <textarea autoFocus rows={4} value={(value as string) ?? ""} onChange={(e) => onChange(e.target.value)} className={cx(inputCls, "h-auto py-2.5")} />
      </div>
    );
  }
  return <input autoFocus value={(value as string) ?? ""} onChange={(e) => onChange(e.target.value)} className={cx(inputCls, "h-11 text-[15px]")} />;
}

// ---------------------------------------------------------------- the sheet
export function StepSheet({ feature, agent, tool, onClose, onDone }: {
  feature: AssistantFeature; agent: string; tool: AgentTool; onClose: () => void; onDone: () => void;
}) {
  const h = useHeal();
  const fill = useRecordFill();
  const steps = feature.steps ?? [];
  const kind = feature.kit_kind ?? "note";
  const [encounter, setEncounter] = useState("");
  const [answers, setAnswers] = useState<Answers>(() => fill(steps, ""));
  const [at, setAt] = useState(-1); // -1 is the patient, steps.length is the review
  const [priority, setPriority] = useState<"routine" | "urgent" | "stat">("routine");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [result, setResult] = useState<Record<string, unknown> | null>(null);
  const [note, setNote] = useState<Note | null>(null);
  const advance = useRef<ReturnType<typeof setTimeout> | null>(null);
  const rail = useRef<HTMLOListElement>(null);
  useEffect(() => { rail.current?.querySelector('[data-on="1"]')?.scrollIntoView({ block: "nearest", inline: "center", behavior: "smooth" }); }, [at]);
  useEffect(() => () => { if (advance.current) clearTimeout(advance.current); }, []);

  const review = steps.length;
  const needPatient = !!feature.needs_patient;
  const missing = steps.filter((f) => f.required && f.type !== "checklist" && !filled(f, answers[f.name]));
  const done = steps.filter((f) => filled(f, answers[f.name])).length;
  const options = useMemo(() => encounterOptions(h), [h]);

  function pickPatient(v: string) {
    setEncounter(v);
    setAnswers((a) => ({ ...a, ...fill(steps, v) }));
    if (v) setAt(0);
  }
  const next = () => setAt((i) => Math.min(review, i + 1));
  const pickedNext = () => { if (advance.current) clearTimeout(advance.current); advance.current = setTimeout(next, 220); };

  async function run() {
    setBusy(true); setErr(null);
    try {
      const clean = Object.fromEntries(Object.entries(answers).filter(([, v]) => v !== undefined && v !== "" && !(Array.isArray(v) && !v.length)));
      const args: Record<string, unknown> = { answers: clean };
      if (encounter) args.encounter_id = Number(encounter);
      if (kind === "request") args.priority = priority;
      const r = await post<{ result: Record<string, unknown> }>(`/api/agents/${agent}/tools/${tool.name}`, { args });
      setResult(r.result); onDone(); h.reload();
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }

  if (note) return <NoteSheet key={note.id} note={note} onClose={() => { setNote(null); onClose(); }} />;
  const f = at >= 0 && at < review ? steps[at] : null;
  const save = kind === "request" ? "Send" : kind === "suggest" ? "Send for sign-off" : "Draft for my signature";
  const pct = Math.round(((at < 0 ? 0 : Math.min(at, review)) / Math.max(1, review)) * 100);

  return (
    <Sheet open onClose={onClose} width={620} title={feature.title} subtitle={feature.blurb}>
      {/* the steps, as a rail you can jump along */}
      <div className="sticky -top-px z-10 -mx-5 mb-4 border-b border-line/70 bg-canvas px-5 pb-3">
        <div className="h-1 overflow-hidden rounded-full bg-well"><div className="h-full rounded-full bg-primary transition-[width] duration-500" style={{ width: `${result ? 100 : pct}%` }} /></div>
        <ol ref={rail} className="mt-2.5 flex gap-1 overflow-x-auto pb-0.5 scrollbar-thin">
          <li><button data-on={at === -1 ? "1" : undefined} onClick={() => setAt(-1)} className={cx("whitespace-nowrap rounded-full px-2.5 py-1 text-[11.5px] font-semibold", at === -1 ? "bg-primary text-on-primary" : encounter ? "bg-primary/12 text-primary" : "bg-well text-muted")}>
            {encounter ? options.find((o) => o.value === encounter)?.label ?? "Patient" : needPatient ? "Patient" : "Patient (optional)"}</button></li>
          {steps.map((s, i) => (
            <li key={s.name}><button data-on={at === i ? "1" : undefined} onClick={() => setAt(i)} title={s.label}
              className={cx("max-w-[140px] truncate whitespace-nowrap rounded-full px-2.5 py-1 text-[11.5px] font-semibold",
                at === i ? "bg-primary text-on-primary" : filled(s, answers[s.name]) ? "bg-primary/12 text-primary" : "bg-well text-muted")}>
              {i + 1}. {s.label}</button></li>
          ))}
          <li><button data-on={at === review ? "1" : undefined} onClick={() => setAt(review)} className={cx("whitespace-nowrap rounded-full px-2.5 py-1 text-[11.5px] font-semibold", at === review ? "bg-ink text-canvas" : "bg-well text-muted")}>Review</button></li>
        </ol>
      </div>

      {result ? (
        <Result value={result} onOpenNote={(id, body, title) => setNote({ id, body, title, encounter_id: encounter ? Number(encounter) : null, kind: "",
          drafted_by_agent: agent, requested_by: null, status: "draft", signed_by: null, signed_at: null, created_at: new Date().toISOString() })}
          onApprovals={() => { onClose(); h.go("approvals"); }} />
      ) : at === -1 ? (
        <section className="animate-rise space-y-3">
          <p className="text-[12px] font-semibold uppercase tracking-[0.06em] text-faint">Who is this for?</p>
          <Picker value={encounter} onChange={pickPatient} options={options} placeholder="Choose a patient in hospital…" allowClear />
          <p className="text-[12.5px] text-muted">Picking the patient fills in what the record already knows, such as allergies, the reason for the visit and the latest vitals. You can change any of it.</p>
          <div className="flex justify-end gap-2 pt-2">
            {!needPatient && <Button onClick={() => setAt(0)}>{encounter ? "Next" : "No patient, continue"}</Button>}
            {needPatient && <Button variant="primary" icon="arrow_forward" disabled={!encounter} onClick={() => setAt(0)}>Next</Button>}
          </div>
        </section>
      ) : f ? (
        <section key={f.name} className="animate-rise">
          <p className="text-[12px] font-semibold uppercase tracking-[0.06em] text-faint">Step {at + 1} of {review}{!f.required && " · optional"}</p>
          <h3 className="mt-1 mb-4 text-[20px] font-bold tracking-[-0.02em]">{f.label}</h3>
          <Control f={f} value={answers[f.name]} onChange={(v) => setAnswers({ ...answers, [f.name]: v })} onPicked={pickedNext} />
          {f.prefill && filled(f, answers[f.name]) && encounter && <p className="mt-2 flex items-center gap-1 text-[12px] text-muted"><Icon name="auto_awesome" size={14} /> Filled from the record. Change it if it’s out of date.</p>}
          <div className="mt-6 flex items-center gap-2">
            <Button icon="arrow_back" onClick={() => setAt(at - 1)}>Back</Button>
            <span className="flex-1" />
            {!filled(f, answers[f.name]) && !f.required && <Button variant="ghost" onClick={next}>Skip</Button>}
            <Button variant="primary" icon={at === review - 1 ? "fact_check" : "arrow_forward"} onClick={next}>{at === review - 1 ? "Review" : "Next"}</Button>
          </div>
        </section>
      ) : (
        <section className="animate-rise space-y-4">
          <div className="flex items-baseline justify-between">
            <h3 className="text-[20px] font-bold tracking-[-0.02em]">Check and {kind === "request" ? "send" : "save"}</h3>
            <span className="text-[12px] text-muted tnum">{done} of {review} answered</span>
          </div>
          <ul className="divide-y divide-line/70 overflow-hidden rounded-card bg-surface shadow-card">
            {steps.map((s, i) => {
              const v = show(s, answers[s.name]);
              const gap = s.required && s.type !== "checklist" && !v;
              const notDone = s.type === "checklist" && (answers[s.name]?.length ?? 0) < s.options.length;
              return (
                <li key={s.name}>
                  <button onClick={() => setAt(i)} className="flex w-full items-start gap-3 px-4 py-2.5 text-left hover:bg-canvas">
                    <span className="w-[38%] shrink-0 text-[12.5px] text-muted">{s.label}</span>
                    <span className={cx("min-w-0 flex-1 text-[13px]", gap ? "font-medium text-t2" : !v ? "text-faint" : "text-ink")}>
                      {gap ? "Still to fill in" : v || "Skipped"}
                      {notDone && <span className="ml-1.5 rounded-full bg-t2-bg px-1.5 py-0.5 text-[10.5px] font-semibold text-t2">not all ticked</span>}
                    </span>
                    <Icon name="edit" size={15} className="mt-0.5 text-faint" />
                  </button>
                </li>
              );
            })}
          </ul>
          {kind === "request" && (
            <div className="flex items-center justify-between gap-3 rounded-card bg-surface p-3 shadow-card">
              <span className="text-[13px] font-medium">How soon</span>
              <Segmented value={priority} onChange={setPriority} options={[{ id: "routine", label: "Routine" }, { id: "urgent", label: "Urgent" }, { id: "stat", label: "Now (stat)" }]} />
            </div>
          )}
          {needPatient && !encounter && <ErrorNote error="Pick the patient first (the first step)." />}
          {err && <ErrorNote error={err} />}
          <p className="text-[12px] text-muted">
            {kind === "suggest" ? `Nothing happens until ${tool.approver_role ? approverText(tool.approver_role) : "the right person"} signs it.`
              : kind === "request" ? "It goes straight into the other team’s job list." : "Your answers become the document word for word. You read it and sign."}
          </p>
          <Button variant="primary" className="w-full" icon={kind === "request" ? "send" : kind === "suggest" ? "front_hand" : "draw"}
            disabled={busy || missing.length > 0 || (needPatient && !encounter)} onClick={run}>
            {busy ? "Working…" : missing.length ? `${missing.length} step${missing.length > 1 ? "s" : ""} still to fill in` : save}
          </Button>
        </section>
      )}
    </Sheet>
  );
}
