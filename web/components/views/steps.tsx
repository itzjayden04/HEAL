"use client";
// Step-by-step forms for paperwork and requests. Hospital work is procedural, so each document is walked through its
// known steps with the control that fits each one: pick one, tick several, a checklist, a number with its unit, a time.
// Picking the patient fills what the record already knows (allergies, complaint, vitals, weight, ward). Nothing is
// guessed by a model: the answers go into the document word for word, and a person still signs it.
import { useEffect, useMemo, useRef, useState } from "react";
import { post } from "@/lib/api";
import { approverText } from "@/lib/roles";
import { useHeal } from "@/lib/store";
import { useApi } from "@/lib/useApi";
import type { AgentTool, AssistantFeature, Drug, Note, StepField } from "@/lib/types";
import { allergyStatusOf } from "../genes";
import { NoteSheet } from "../notes";
import { Sheet } from "../overlay";
import { encounterOptions, Picker } from "../picker";
import { Button, cx, ErrorNote, Icon, inputCls, Segmented } from "../ui";
import { Result } from "./agent";

export type Val = string | string[] | undefined;
export type Answers = Record<string, Val | Record<string, string>>;
export type Why = Record<string, string>;

const ALLERGY_MATCH: [RegExp, string][] = [[/penicillin/i, "Penicillin"], [/cephalo/i, "Cephalosporin"], [/nsaid|ibuprofen|aspirin/i, "NSAID"],
  [/sulfa|sulph/i, "Sulfa"], [/codeine|opioid|morphine/i, "Codeine or opioid"], [/latex/i, "Latex"], [/contrast|iodine/i, "Iodine contrast"],
  [/egg/i, "Egg"], [/peanut/i, "Peanut"]];
/** Why a checklist item wasn't done. Matches NOT_DONE_REASONS in api/app/forms.py. */
const NOT_DONE = ["Not applicable", "Not needed", "Deferred", "Patient declined", "Not available"];
const WHY = "__why";

const pad = (n: number) => String(n).padStart(2, "0");
const nowTime = () => { const d = new Date(); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const today = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };

// ---------------------------------------------------------------- vital signs, one number each
/** Usual adult range: the NEWS2 band that scores 0. Outside it the box turns amber; it never blocks. */
const VITALS: { key: string; label: string; unit: string; lo: number; hi: number; step: number }[] = [
  { key: "HR", label: "Pulse", unit: "/min", lo: 51, hi: 90, step: 1 },
  { key: "SBP", label: "BP systolic", unit: "mmHg", lo: 111, hi: 219, step: 1 },
  { key: "DBP", label: "BP diastolic", unit: "mmHg", lo: 40, hi: 90, step: 1 },
  { key: "RR", label: "Breathing", unit: "/min", lo: 12, hi: 20, step: 1 },
  { key: "SpO2", label: "SpO2", unit: "%", lo: 96, hi: 100, step: 1 },
  { key: "T", label: "Temperature", unit: "°C", lo: 36.1, hi: 38, step: 0.1 },
];
export function parseVitals(s: string | undefined): Record<string, string> {
  const t = s ?? "", out: Record<string, string> = {};
  const m = (re: RegExp) => t.match(re)?.[1];
  const bp = t.match(/BP\s*(\d+)\s*\/\s*(\d+)?/);
  out.HR = m(/HR\s*([\d.]+)/) ?? ""; out.SBP = bp?.[1] ?? ""; out.DBP = bp?.[2] ?? "";
  out.RR = m(/RR\s*([\d.]+)/) ?? ""; out.SpO2 = m(/SpO2\s*([\d.]+)/) ?? ""; out.T = m(/\bT\s*([\d.]+)/) ?? "";
  return out;
}
export function formatVitals(v: Record<string, string>): string {
  return [v.HR && `HR ${v.HR}`, (v.SBP || v.DBP) && `BP ${v.SBP || "?"}/${v.DBP || "?"}`, v.RR && `RR ${v.RR}`, v.SpO2 && `SpO2 ${v.SpO2}%`, v.T && `T ${v.T}°C`]
    .filter(Boolean).join(", ");
}

export function filled(f: StepField, v: Val | Why) {
  if (f.type === "numbers") return Array.isArray(v) && v.some((x) => String(x).trim() !== "");
  if (Array.isArray(v)) return v.length > 0;
  return typeof v === "string" && v.trim() !== "";
}

/** A follow-up shows only when the step it hangs on was answered the way it names (forms.visible on the server). */
export function visible(f: StepField, answers: Answers) {
  const w = f.when;
  if (!w) return true;
  const v = answers[w.field];
  if (v === undefined || v === "" || (Array.isArray(v) && !v.length) || (typeof v === "object" && !Array.isArray(v))) return false;
  const hit = Array.isArray(v) ? v.includes(w.value) : v === w.value;
  return w.op === "=" ? hit : !hit;
}

function show(f: StepField, v: Val | Why): string {
  if (!filled(f, v)) return "";
  if (f.type === "numbers" && Array.isArray(v)) return f.options.map((o, i) => (v[i] ?? "").trim() && `${o} ${v[i]}${f.unit ? ` ${f.unit}` : ""}`).filter(Boolean).join(" · ");
  if (Array.isArray(v)) return f.type === "checklist" ? `${v.length} of ${f.options.length} done` : f.type === "rows" ? `${v.length} item${v.length > 1 ? "s" : ""}: ${v.join("; ")}` : v.join(", ");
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
        // Every recorded allergy goes in, under the list's own name where there is one and word for word where
        // there is not. "No known allergies" is filled only when somebody actually asked and confirmed it: an
        // empty list on its own is the "nobody asked" state, and a clinician must not sign that as a positive
        // statement. Left blank, so the person filling the form answers it themselves.
        if (p.allergies.length === 0) v = allergyStatusOf(p) === "none_confirmed" && f.options.includes("No known allergies") ? ["No known allergies"] : undefined;
        else v = [...new Set(p.allergies.map((a) => ALLERGY_MATCH.find(([re]) => re.test(a))?.[1] ?? a))];
      } else if (f.prefill === "complaint") v = enc.chief_complaint ?? undefined;
      else if (f.prefill === "vitals") {
        const vt = enc.vitals ?? {};
        v = formatVitals({ HR: vt.hr ? String(vt.hr) : "", SBP: vt.sbp ? String(vt.sbp) : "", DBP: vt.dbp ? String(vt.dbp) : "", RR: vt.rr ? String(vt.rr) : "",
          SpO2: vt.spo2 ? String(vt.spo2) : "", T: vt.temp ? String(vt.temp) : "" }) || undefined;
      } else if (f.prefill === "weight") v = p.weight_kg == null ? undefined : f.type === "numbers" ? [String(p.weight_kg), ...f.options.slice(1).map(() => "")] : String(p.weight_kg);
      else if (f.prefill === "patient") v = `${p.full_name} (${p.mrn})`;
      else if (f.prefill === "ward") v = bed && f.options.includes(bed.ward) ? bed.ward : f.type === "text" ? bed?.ward : undefined;
      else if (f.prefill === "bed") v = bed ? `${bed.ward} ${bed.label}` : undefined;
      if (v !== undefined && (!Array.isArray(v) || v.length)) out[f.name] = v;
    }
    return out;
  };
}

// ---------------------------------------------------------------- small pieces
const chipCls = (on: boolean) => cx("fx-toggle min-h-10 rounded-[12px] border px-3.5 py-2 text-left text-body font-medium transition-colors",
  on ? "border-primary bg-primary/12 text-ink" : "border-line bg-surface text-ink-2 hover:border-line-strong hover:text-ink");
const Key = ({ n }: { n: number }) => n <= 9 ? <kbd className="hidden h-[18px] min-w-[18px] place-items-center rounded-[5px] bg-well px-1 text-caption font-semibold text-faint sm:grid">{n}</kbd> : null;

/** Type an answer that isn't on the list. Enter adds it. */
export function AddOther({ onAdd, label = "Other", placeholder = "Type it", suggestions }: { onAdd: (v: string) => void; label?: string; placeholder?: string; suggestions?: string[] }) {
  const [open, setOpen] = useState(false);
  const [v, setV] = useState("");
  const id = useMemo(() => `dl-${Math.random().toString(36).slice(2, 8)}`, []);
  const add = () => { if (v.trim()) { onAdd(v.trim()); setV(""); } };
  if (!open) return <button type="button" onClick={() => setOpen(true)} className="fx-soft inline-flex min-h-9 items-center gap-1 rounded-full border border-dashed border-line-strong px-3 py-1.5 text-body font-medium text-muted hover:border-primary hover:text-primary"><Icon name="edit" size={15} />{label}…</button>;
  return (
    <span className="inline-flex items-center gap-1.5">
      <input autoFocus value={v} list={suggestions?.length ? id : undefined} onChange={(e) => setV(e.target.value)} placeholder={placeholder}
        onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); add(); } if (e.key === "Escape") { e.stopPropagation(); setOpen(false); } }}
        className={cx(inputCls, "h-9 w-56")} />
      {suggestions?.length ? <datalist id={id}>{suggestions.map((x) => <option key={x} value={x} />)}</datalist> : null}
      <Button size="sm" variant="primary" disabled={!v.trim()} onClick={add}>Add</Button>
      <button type="button" aria-label="Cancel" onClick={() => { setOpen(false); setV(""); }} className="fx-icon grid h-8 w-8 place-items-center rounded-full text-faint hover:text-ink"><Icon name="close" size={16} /></button>
    </span>
  );
}

function NumberBox({ value, onChange, unit, lo, hi, step = 1, label, warn, autoFocus }: {
  value: string; onChange: (v: string) => void; unit?: string | null; lo?: number | null; hi?: number | null; step?: number; label?: string; warn?: boolean; autoFocus?: boolean;
}) {
  const bump = (d: number) => {
    const cur = Number(value || lo || 0) || 0;
    const next = Math.min(hi ?? Infinity, Math.max(lo ?? -Infinity, cur + d));
    onChange(String(Math.round(next * 100) / 100));
  };
  return (
    <div>
      {label && <p className="mb-1 text-caption font-medium text-muted">{label}</p>}
      <div className="flex items-center gap-1.5">
        <button type="button" aria-label={`Less${label ? ` ${label}` : ""}`} onClick={() => bump(-step)} className="fx-icon grid h-10 w-9 shrink-0 place-items-center rounded-[10px] bg-well text-ink-2 hover:text-ink"><Icon name="remove" size={18} /></button>
        <label className={cx("flex h-10 min-w-0 flex-1 items-center rounded-[10px] border bg-surface px-2.5 focus-within:border-primary", warn ? "border-t2-line bg-t2-bg/50" : "border-line")}>
          <input autoFocus={autoFocus} inputMode="decimal" aria-label={label} value={value} onChange={(e) => onChange(e.target.value.replace(/[^\d.\-]/g, ""))}
            className="w-full min-w-0 bg-transparent text-title font-semibold tnum outline-none" />
          {unit && <span className="shrink-0 pl-1 text-caption text-muted">{unit}</span>}
        </label>
        <button type="button" aria-label={`More${label ? ` ${label}` : ""}`} onClick={() => bump(step)} className="fx-icon grid h-10 w-9 shrink-0 place-items-center rounded-[10px] bg-well text-ink-2 hover:text-ink"><Icon name="add" size={18} /></button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- one control
export function Control({ f, value, onChange, onPicked, why, onWhy, suggestions, bare = false, focus = true }: {
  f: StepField; value: Val; onChange: (v: Val) => void; onPicked: () => void;
  /** Take the cursor when shown (one question at a time). Off when many controls sit on one form. */
  focus?: boolean;
  /** No number-key hints and no count/filter line: for controls placed inside another layout. */
  bare?: boolean;
  /** Checklist only: why each unticked item wasn't done. */
  why?: Why; onWhy?: (w: Why) => void;
  /** Rows only: names to suggest while typing (the formulary, for medicine lists). */
  suggestions?: string[];
}) {
  const list = Array.isArray(value) ? value : [];
  const [q, setQ] = useState("");
  const K = ({ n }: { n: number }) => (bare ? null : <Key n={n} />);
  if (f.type === "choice") {
    const custom = typeof value === "string" && value && !f.options.includes(value) ? value : null;
    return (
      <div className="space-y-2">
        <div className={cx("grid gap-2", f.options.length <= 3 ? "grid-cols-3" : "sm:grid-cols-2")}>
          {f.options.map((o, i) => (
            <button key={o} type="button" aria-pressed={value === o} className={chipCls(value === o)}
              onClick={() => { onChange(value === o ? undefined : o); if (value !== o) onPicked(); }}>
              <span className="flex items-center gap-2">{value === o ? <Icon name="check" size={16} className="text-primary" /> : <K n={i + 1} />}<span className="flex-1">{o}</span></span>
            </button>
          ))}
        </div>
        {custom && (
          <span className={cx(chipCls(true), "inline-flex items-center gap-2")}><Icon name="check" size={16} className="text-primary" />{custom}
            <button type="button" aria-label="Remove" onClick={() => onChange(undefined)} className="text-faint hover:text-ink"><Icon name="close" size={15} /></button></span>
        )}
        {f.other && !custom && <AddOther onAdd={(v) => { onChange(v); onPicked(); }} />}
      </div>
    );
  }
  if (f.type === "multi") {
    const toggle = (o: string) => {
      if (list.includes(o)) return onChange(list.filter((x) => x !== o));
      if (f.exclusive && o === f.exclusive) return onChange([o]);
      return onChange([...list.filter((x) => x !== f.exclusive), o]);
    };
    const extra = list.filter((x) => !f.options.includes(x));
    const many = f.options.length > 9;
    const shown = q ? f.options.filter((o) => o.toLowerCase().includes(q.toLowerCase())) : f.options;
    return (
      <div className="space-y-2.5">
        {!bare && <div className="flex flex-wrap items-center gap-2 text-caption text-muted">
          <span className="font-medium tnum">{list.length ? `${list.length} picked` : "Pick all that apply"}</span>
          {list.length > 0 && <button type="button" onClick={() => onChange([])} className="font-semibold text-primary hover:underline">Clear</button>}
          {many && (
            <label className="ml-auto flex h-8 w-48 items-center gap-1.5 rounded-full bg-well px-2.5">
              <Icon name="search" size={15} className="text-faint" />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter" className="min-w-0 flex-1 bg-transparent text-body text-ink outline-none" />
            </label>
          )}
        </div>}
        <div className="flex flex-wrap gap-2">
          {shown.map((o) => {
            const i = f.options.indexOf(o);
            return (
              <button key={o} type="button" aria-pressed={list.includes(o)} onClick={() => toggle(o)} className={cx(chipCls(list.includes(o)), "rounded-full py-1.5")}>
                <span className="flex items-center gap-1.5">{list.includes(o) ? <Icon name="check_circle" size={16} fill className="text-primary" /> : q || bare ? <Icon name="add" size={16} className="text-faint" /> : <K n={i + 1} />}{o}</span>
              </button>
            );
          })}
          {extra.map((o) => (
            <span key={o} className={cx(chipCls(true), "inline-flex items-center gap-1.5 rounded-full py-1.5")}><Icon name="check_circle" size={16} fill className="text-primary" />{o}
              <button type="button" aria-label={`Remove ${o}`} onClick={() => onChange(list.filter((x) => x !== o))} className="text-faint hover:text-ink"><Icon name="close" size={15} /></button></span>
          ))}
          {f.other && <AddOther onAdd={(v) => !list.includes(v) && onChange([...list.filter((x) => x !== f.exclusive), v])} />}
        </div>
      </div>
    );
  }
  if (f.type === "checklist") {
    const all = list.length === f.options.length;
    const w = why ?? {};
    return (
      <div className="space-y-2">
        <div className="flex items-center gap-2">
          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-well"><div className="h-full rounded-full bg-primary transition-[width] duration-300" style={{ width: `${(list.length / f.options.length) * 100}%` }} /></div>
          <span className="text-caption font-medium text-muted tnum">{list.length} of {f.options.length}</span>
        </div>
        <div className="overflow-hidden rounded-[14px] border border-line bg-surface">
          {f.options.map((o, i) => {
            const on = list.includes(o);
            return (
              <div key={o} className={cx("flex items-center gap-2 pr-2", i > 0 && "border-t border-line/70")}>
                <button type="button" role="checkbox" aria-checked={on} onClick={() => {
                  onChange(on ? list.filter((x) => x !== o) : [...list, o]);
                  if (!on && w[o] && onWhy) { const { [o]: _, ...rest } = w; onWhy(rest); }
                }} className="flex min-w-0 flex-1 items-center gap-3 px-3.5 py-2.5 text-left text-body transition-colors hover:bg-canvas">
                  <span className={cx("grid h-5 w-5 shrink-0 place-items-center rounded-[6px] border-2 transition-colors", on ? "border-primary bg-primary text-on-primary" : "border-line-strong")}>
                    {on && <Icon name="check" size={14} />}
                  </span>
                  <span className={cx("flex-1", on ? "text-ink" : w[o] ? "text-muted line-through decoration-faint" : "text-ink-2")}>{o}</span>
                  {!on && <K n={i + 1} />}
                </button>
                {!on && onWhy && (
                  <select aria-label={`Why ${o} isn't done`} value={w[o] ?? ""} onChange={(e) => { const { [o]: _, ...rest } = w; onWhy(e.target.value ? { ...rest, [o]: e.target.value } : rest); }}
                    className={cx("h-8 max-w-[140px] rounded-[8px] border bg-surface px-1.5 text-caption", w[o] ? "border-line text-ink-2" : "border-transparent text-faint hover:border-line")}>
                    <option value="">Why not?</option>
                    {NOT_DONE.map((r) => <option key={r} value={r}>{r}</option>)}
                  </select>
                )}
              </div>
            );
          })}
          <button type="button" onClick={() => onChange(all ? [] : [...f.options])} className="w-full border-t border-line/70 px-3.5 py-2 text-left text-body font-semibold text-primary hover:bg-canvas">
            {all ? "Clear all" : "Tick all"}
          </button>
        </div>
        {!all && list.length > 0 && onWhy && <p className="text-caption text-muted">Anything left unticked is listed as not done. Pick a reason so the record says why.</p>}
      </div>
    );
  }
  if (f.type === "scale") {
    const lo = f.min ?? 0, hi = f.max ?? 10;
    const tone = (n: number) => { const r = (n - lo) / Math.max(1, hi - lo); return r >= 0.7 ? "bg-critical text-white border-critical" : r >= 0.4 ? "bg-t2 text-white border-t2" : "bg-primary text-on-primary border-primary"; };
    return (
      <div>
        <div className="flex flex-wrap gap-1.5">
          {Array.from({ length: hi - lo + 1 }, (_, i) => String(lo + i)).map((n) => (
            <button key={n} type="button" aria-pressed={value === n} onClick={() => { onChange(n); onPicked(); }}
              className={cx("fx-toggle grid h-11 w-11 place-items-center rounded-[12px] border text-title font-semibold tnum",
                value === n ? tone(Number(n)) : "border-line bg-surface hover:border-line-strong")}>{n}</button>
          ))}
        </div>
        <div className="mt-1.5 flex justify-between text-caption text-faint" style={{ maxWidth: `${(hi - lo + 1) * 50}px` }}><span>{lo} none</span><span>{hi} worst</span></div>
      </div>
    );
  }
  if (f.type === "number") {
    const n = Number(value);
    const out = value !== undefined && value !== "" && !Number.isNaN(n) && ((f.min != null && n < f.min) || (f.max != null && n > f.max));
    return (
      <div className="max-w-[260px]">
        <NumberBox autoFocus={focus} value={(value as string) ?? ""} onChange={onChange} unit={f.unit} lo={f.min} hi={f.max} warn={out} />
        {f.min != null && f.max != null && <p className={cx("mt-1.5 text-caption", out ? "font-medium text-t2" : "text-faint")}>{out ? "Outside the expected range. Check it." : `Usually ${f.min}–${f.max}${f.unit ? ` ${f.unit}` : ""}`}</p>}
      </div>
    );
  }
  if (f.type === "numbers") {
    const vals = f.options.map((_, i) => list[i] ?? "");
    return (
      <div className={cx("grid gap-3", f.options.length >= 3 ? "sm:grid-cols-3" : "sm:grid-cols-2")}>
        {f.options.map((o, i) => (
          <NumberBox key={o} label={o} autoFocus={focus && i === 0} unit={f.unit} value={vals[i]} onChange={(v) => onChange(vals.map((x, j) => (j === i ? v : x)))} />
        ))}
      </div>
    );
  }
  if (f.type === "vitals") {
    const v = parseVitals(value as string | undefined);
    const set = (k: string, x: string) => onChange(formatVitals({ ...v, [k]: x }) || undefined);
    const odd = VITALS.filter((x) => v[x.key] !== "" && !Number.isNaN(Number(v[x.key])) && (Number(v[x.key]) < x.lo || Number(v[x.key]) > x.hi));
    return (
      <div className="space-y-2">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {VITALS.map((x, i) => (
            <NumberBox key={x.key} label={x.label} autoFocus={focus && i === 0 && !value} unit={x.unit} step={x.step} value={v[x.key]} onChange={(y) => set(x.key, y)}
              warn={odd.includes(x)} />
          ))}
        </div>
        <p className={cx("text-caption", odd.length ? "font-medium text-t2" : "text-faint")}>
          {odd.length ? `Outside the usual adult range: ${odd.map((x) => x.label).join(", ")}.` : "Amber means outside the usual adult range. It never blocks saving."}
        </p>
      </div>
    );
  }
  if (f.type === "rows") {
    const add = (x: string) => { if (x.trim() && !list.includes(x.trim())) onChange([...list, x.trim()]); };
    const move = (i: number, d: number) => { const j = i + d; if (j < 0 || j >= list.length) return; const c = [...list]; [c[i], c[j]] = [c[j], c[i]]; onChange(c); };
    return (
      <div className="space-y-2.5">
        {list.length > 0 && (
          <ol className="overflow-hidden rounded-[14px] border border-line bg-surface">
            {list.map((x, i) => (
              <li key={`${x}-${i}`} className={cx("flex items-center gap-2 px-3 py-2 text-body", i > 0 && "border-t border-line/70")}>
                <span className="w-5 text-right text-caption font-semibold text-faint tnum">{i + 1}.</span>
                <input value={x} aria-label={`Item ${i + 1}`} onChange={(e) => onChange(list.map((y, j) => (j === i ? e.target.value : y)))} className="min-w-0 flex-1 bg-transparent outline-none" />
                <button type="button" aria-label="Move up" disabled={i === 0} onClick={() => move(i, -1)} className="fx-icon grid h-7 w-7 place-items-center rounded-full text-faint hover:text-ink disabled:opacity-30"><Icon name="arrow_upward" size={15} /></button>
                <button type="button" aria-label="Move down" disabled={i === list.length - 1} onClick={() => move(i, 1)} className="fx-icon grid h-7 w-7 place-items-center rounded-full text-faint hover:text-ink disabled:opacity-30"><Icon name="arrow_downward" size={15} /></button>
                <button type="button" aria-label={`Remove ${x}`} onClick={() => onChange(list.filter((_, j) => j !== i))} className="fx-icon grid h-7 w-7 place-items-center rounded-full text-faint hover:text-critical"><Icon name="close" size={15} /></button>
              </li>
            ))}
          </ol>
        )}
        <RowInput onAdd={add} suggestions={suggestions} first={focus && !list.length} />
        {f.chips.filter((c) => !list.includes(c)).length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {f.chips.filter((c) => !list.includes(c)).map((c) => <button key={c} type="button" onClick={() => add(c)} className="fx-soft rounded-full bg-well px-2.5 py-1 text-caption font-medium text-ink-2 hover:text-primary">+ {c}</button>)}
          </div>
        )}
      </div>
    );
  }
  if (f.type === "time" || f.type === "date") {
    return (
      <div className="flex items-center gap-2">
        <input type={f.type} value={(value as string) ?? ""} onChange={(e) => onChange(e.target.value)} className={cx(inputCls, "h-11 w-48 text-title")} />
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
            {f.chips.map((c) => <button key={c} type="button" onClick={() => add(c)} className="fx-soft rounded-full bg-well px-2.5 py-1 text-caption font-medium text-ink-2 hover:text-primary">+ {c}</button>)}
          </div>
        )}
        <textarea autoFocus={focus} rows={4} value={(value as string) ?? ""} onChange={(e) => onChange(e.target.value)} className={cx(inputCls, "h-auto py-2.5")} />
      </div>
    );
  }
  return <input autoFocus={focus} value={(value as string) ?? ""} onChange={(e) => onChange(e.target.value)} className={cx(inputCls, "h-11 text-title")} />;
}

function RowInput({ onAdd, suggestions, first }: { onAdd: (v: string) => void; suggestions?: string[]; first: boolean }) {
  const [v, setV] = useState("");
  const id = useMemo(() => `rows-${Math.random().toString(36).slice(2, 8)}`, []);
  const add = () => { if (v.trim()) { onAdd(v); setV(""); } };
  return (
    <div className="flex items-center gap-2">
      <input autoFocus={first} value={v} list={suggestions?.length ? id : undefined} onChange={(e) => setV(e.target.value)} placeholder={first ? "Type the first item, then Enter" : "Add another, then Enter"}
        onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); add(); } }} className={cx(inputCls, "h-10 flex-1")} />
      {suggestions?.length ? <datalist id={id}>{suggestions.map((x) => <option key={x} value={x} />)}</datalist> : null}
      <Button icon="add" disabled={!v.trim()} onClick={add}>Add</Button>
    </div>
  );
}

// ---------------------------------------------------------------- the sheet
export function StepSheet({ feature, agent, tool, onClose, onDone }: {
  feature: AssistantFeature; agent: string; tool: AgentTool; onClose: () => void; onDone: () => void;
}) {
  const h = useHeal();
  const fill = useRecordFill();
  const all = feature.steps ?? [];
  const kind = feature.kit_kind ?? "note";
  const [encounter, setEncounter] = useState("");
  const [answers, setAnswers] = useState<Answers>(() => fill(all, ""));
  // Follow-up steps come and go with the answers they hang on.
  const steps = useMemo(() => all.filter((f) => visible(f, answers)), [all, answers]);
  const medicines = all.some((f) => f.type === "rows" && /medicine|charted/i.test(f.label));
  const { data: drugs } = useApi<Drug[]>(medicines ? "/api/formulary" : null);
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
  const missing = steps.filter((f) => f.required && f.type !== "checklist" && !filled(f, answers[f.name] as Val));
  const done = steps.filter((f) => filled(f, answers[f.name] as Val)).length;
  const options = useMemo(() => encounterOptions(h), [h]);

  function pickPatient(v: string) {
    setEncounter(v);
    // A new patient clears everything the last one filled in first. Otherwise a field the new patient has no
    // value for keeps the old patient's: their weight, their vitals, their bed, their allergies.
    setAnswers((a) => {
      const kept = Object.fromEntries(Object.entries(a).filter(([k]) => !all.some((f) => f.prefill && (f.name === k || `${f.name}${WHY}` === k))));
      return { ...kept, ...fill(all, v) };
    });
    if (v) setAt(0);
  }
  const next = () => setAt((i) => Math.min(review, i + 1));
  const pickedNext = () => { if (advance.current) clearTimeout(advance.current); advance.current = setTimeout(next, 220); };

  async function run() {
    setBusy(true); setErr(null);
    try {
      const shown = new Set(steps.map((f) => f.name));
      const clean = Object.fromEntries(Object.entries(answers).filter(([k, v]) => {
        if (v === undefined || v === "" || (Array.isArray(v) && !v.some((x) => String(x).trim()))) return false;
        if (typeof v === "object" && !Array.isArray(v)) return Object.keys(v).length > 0 && shown.has(k.replace(/__why$/, ""));
        return shown.has(k); // a follow-up that was hidden again doesn't go in
      }));
      const args: Record<string, unknown> = { answers: clean };
      if (encounter) args.encounter_id = Number(encounter);
      if (kind === "request") args.priority = priority;
      const r = await post<{ result: Record<string, unknown> }>(`/api/agents/${agent}/tools/${tool.name}`, { args });
      setResult(r.result); onDone(); h.reload();
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }

  const f = at >= 0 && at < review ? steps[at] : null;
  const save = kind === "request" ? "Send" : kind === "suggest" ? "Send for sign-off" : "Draft for my signature";
  const set = (name: string, v: Val | Why) => setAnswers((a) => ({ ...a, [name]: v }));

  // Keys: 1–9 picks (or ticks) that option, Enter goes on. Typing in a box is left alone.
  useEffect(() => {
    if (!f || result) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "Enter") { if (t?.tagName !== "BUTTON") { e.preventDefault(); next(); } return; }
      const n = Number(e.key);
      if (!n || n > f.options.length || !["choice", "multi", "checklist"].includes(f.type)) return;
      const o = f.options[n - 1], cur = answers[f.name];
      e.preventDefault();
      if (f.type === "choice") { set(f.name, cur === o ? undefined : o); if (cur !== o) pickedNext(); return; }
      const list = Array.isArray(cur) ? cur : [];
      if (list.includes(o)) set(f.name, list.filter((x) => x !== o));
      else if (f.exclusive && o === f.exclusive) set(f.name, [o]);
      else set(f.name, [...list.filter((x) => x !== f.exclusive), o]);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  if (note) return <NoteSheet key={note.id} note={note} onClose={() => { setNote(null); onClose(); }} />;
  const pct = Math.round(((at < 0 ? 0 : Math.min(at, review)) / Math.max(1, review)) * 100);

  return (
    <Sheet open onClose={onClose} width={620} title={feature.title} subtitle={feature.blurb}>
      {/* the steps, as a rail you can jump along */}
      <div className="sticky -top-px z-10 -mx-5 mb-4 border-b border-line/70 bg-canvas px-5 pb-3">
        <div className="h-1 overflow-hidden rounded-full bg-well"><div className="h-full rounded-full bg-primary transition-[width] duration-500" style={{ width: `${result ? 100 : pct}%` }} /></div>
        <ol ref={rail} className="mt-2.5 flex gap-1 overflow-x-auto pb-0.5 scrollbar-thin">
          <li><button data-on={at === -1 ? "1" : undefined} onClick={() => setAt(-1)} className={cx("whitespace-nowrap rounded-full px-2.5 py-1 text-caption font-semibold", at === -1 ? "bg-primary text-on-primary" : encounter ? "bg-primary/12 text-primary" : "bg-well text-muted")}>
            {encounter ? options.find((o) => o.value === encounter)?.label ?? "Patient" : needPatient ? "Patient" : "Patient (optional)"}</button></li>
          {steps.map((s, i) => (
            <li key={s.name}><button data-on={at === i ? "1" : undefined} onClick={() => setAt(i)} title={s.label}
              className={cx("max-w-[140px] truncate whitespace-nowrap rounded-full px-2.5 py-1 text-caption font-semibold",
                at === i ? "bg-primary text-on-primary" : filled(s, answers[s.name] as Val) ? "bg-primary/12 text-primary" : "bg-well text-muted", s.when && "italic")}>
              {s.when ? "↳" : `${i + 1}.`} {s.label}</button></li>
          ))}
          <li><button data-on={at === review ? "1" : undefined} onClick={() => setAt(review)} className={cx("whitespace-nowrap rounded-full px-2.5 py-1 text-caption font-semibold", at === review ? "bg-ink text-canvas" : "bg-well text-muted")}>Review</button></li>
        </ol>
      </div>

      {result ? (
        <Result value={result} onOpenNote={(id, body, title) => setNote({ id, body, title, encounter_id: encounter ? Number(encounter) : null, kind: "",
          drafted_by_agent: agent, requested_by: null, status: "draft", signed_by: null, signed_at: null, created_at: new Date().toISOString() })}
          onApprovals={() => { onClose(); h.go("approvals"); }} />
      ) : at === -1 ? (
        <section className="animate-rise space-y-3">
          <p className="text-caption font-semibold uppercase tracking-[0.06em] text-faint">Who is this for?</p>
          <Picker value={encounter} onChange={pickPatient} options={options} placeholder="Choose a patient in hospital…" allowClear />
          <p className="text-body text-muted">Picking the patient fills in what the record already knows, such as allergies, the reason for the visit and the latest vitals. You can change any of it.</p>
          <div className="flex justify-end gap-2 pt-2">
            {!needPatient && <Button onClick={() => setAt(0)}>{encounter ? "Next" : "No patient, continue"}</Button>}
            {needPatient && <Button variant="primary" icon="arrow_forward" disabled={!encounter} onClick={() => setAt(0)}>Next</Button>}
          </div>
        </section>
      ) : f ? (
        <section key={f.name} className="animate-rise">
          <p className="flex items-center gap-1.5 text-caption font-semibold uppercase tracking-[0.06em] text-faint">
            {f.when ? <><Icon name="subdirectory_arrow_right" size={15} className="text-primary" /><span className="text-primary">Follow-up</span> · because {f.when.op === "=" ? `“${f.when.value}”` : `not “${f.when.value}”`}</> : <>Step {at + 1} of {review}</>}
            {!f.required && !f.when && " · optional"}
          </p>
          <h3 className="mt-1 mb-4 text-heading font-bold tracking-[-0.02em]">{f.label}</h3>
          <Control f={f} value={answers[f.name] as Val} onChange={(v) => set(f.name, v)} onPicked={pickedNext}
            why={answers[f.name + "__why"] as Why | undefined} onWhy={(w) => set(f.name + "__why", Object.keys(w).length ? w : undefined)}
            suggestions={f.type === "rows" && drugs && /medicine|charted/i.test(f.label) ? drugs.map((d) => d.name) : undefined} />
          {["choice", "multi", "checklist"].includes(f.type) && f.options.length > 1 && (
            <p className="mt-3 hidden text-caption text-faint sm:block">Keys: 1–{Math.min(9, f.options.length)} to {f.type === "choice" ? "pick" : "tick"}, Enter for the next step.</p>
          )}
          {f.prefill && filled(f, answers[f.name] as Val) && encounter && <p className="mt-2 flex items-center gap-1 text-caption text-muted"><Icon name="auto_awesome" size={14} /> Filled from the record. Change it if it’s out of date.</p>}
          <div className="mt-6 flex items-center gap-2">
            <Button icon="arrow_back" onClick={() => setAt(at - 1)}>Back</Button>
            <span className="flex-1" />
            {!filled(f, answers[f.name] as Val) && !f.required && <Button variant="ghost" onClick={next}>Skip</Button>}
            <Button variant="primary" icon={at === review - 1 ? "fact_check" : "arrow_forward"} onClick={next}>{at === review - 1 ? "Review" : "Next"}</Button>
          </div>
        </section>
      ) : (
        <section className="animate-rise space-y-4">
          <div className="flex items-baseline justify-between">
            <h3 className="text-heading font-bold tracking-[-0.02em]">Check and {kind === "request" ? "send" : "save"}</h3>
            <span className="text-caption text-muted tnum">{done} of {review} answered</span>
          </div>
          <ul className="divide-y divide-line/70 overflow-hidden rounded-card bg-surface shadow-card">
            {steps.map((s, i) => {
              const v = show(s, answers[s.name] as Val);
              const gap = s.required && s.type !== "checklist" && !v;
              const ticked = Array.isArray(answers[s.name]) ? (answers[s.name] as string[]).length : 0;
              const reasons = (answers[s.name + "__why"] as Why | undefined) ?? {};
              const notDone = s.type === "checklist" && ticked < s.options.length;
              const unexplained = notDone ? s.options.filter((o) => !(answers[s.name] as string[] | undefined)?.includes(o) && !reasons[o]).length : 0;
              return (
                <li key={s.name}>
                  <button onClick={() => setAt(i)} className="flex w-full items-start gap-3 px-4 py-2.5 text-left hover:bg-canvas">
                    <span className={cx("w-[38%] shrink-0 text-body text-muted", s.when && "pl-3")}>{s.when && "↳ "}{s.label}</span>
                    <span className={cx("min-w-0 flex-1 text-body", gap ? "font-medium text-t2" : !v ? "text-faint" : "text-ink")}>
                      {gap ? "Still to fill in" : v || "Skipped"}
                      {notDone && <span className="ml-1.5 rounded-full bg-t2-bg px-1.5 py-0.5 text-caption font-semibold text-t2">{unexplained ? `${unexplained} not done, no reason` : "not all done, reasons given"}</span>}
                    </span>
                    <Icon name="edit" size={15} className="mt-0.5 text-faint" />
                  </button>
                </li>
              );
            })}
          </ul>
          {kind === "request" && (
            <div className="flex items-center justify-between gap-3 rounded-card bg-surface p-3 shadow-card">
              <span className="text-body font-medium">How soon</span>
              <Segmented value={priority} onChange={setPriority} options={[{ id: "routine", label: "Routine" }, { id: "urgent", label: "Urgent" }, { id: "stat", label: "Now (stat)" }]} />
            </div>
          )}
          {needPatient && !encounter && <ErrorNote error="Pick the patient first (the first step)." />}
          {err && <ErrorNote error={err} />}
          <p className="text-caption text-muted">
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
