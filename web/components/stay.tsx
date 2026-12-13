"use client";
// Choices staff make about a patient's stay, drawn the same way everywhere (Patient profile, Task List, bed board):
//   BedPicker   every bed in the hospital, grouped by ward. Free and being-cleaned beds can be picked; a bed with
//               another patient or out of service says why it can't. Nothing is pre-decided for the person.
//   ChoiceForm  any list of step fields (api/app/forms.py spec) drawn with the step-form controls.
import { useMemo, useState } from "react";
import { useHeal } from "@/lib/store";
import type { Bed, StepField } from "@/lib/types";
import { Control, visible, type Answers, type Val } from "./views/steps";
import { cx, Icon } from "./ui";

const STATUS: Record<string, { label: string; cls: string; pick: boolean }> = {
  free: { label: "Free", cls: "border-ok-line bg-ok-bg text-ok", pick: true },
  cleaning: { label: "Being cleaned", cls: "border-t1-line bg-t1-bg text-t1", pick: true },
  reserved: { label: "Held", cls: "border-sys-purple/40 bg-sys-purple/10 text-sys-purple", pick: false },
  occupied: { label: "Occupied", cls: "border-line bg-well text-muted", pick: false },
  blocked: { label: "Out of service", cls: "border-line bg-well text-faint", pick: false },
};
export const bedStatus = (s: string) => STATUS[s] ?? { label: s, cls: "border-line bg-well text-muted", pick: false };

/** Pick any bed. `patientId` lets the patient's own bed or a bed held for them be picked too. */
export function BedPicker({ value, onChange, patientId, label = "Bed" }: {
  value: number | null; onChange: (id: number | null) => void; patientId?: number | null; label?: string;
}) {
  const { beds, patient } = useHeal();
  const [ward, setWard] = useState<string>("all");
  const [type, setType] = useState<string>("all");
  const [onlyFree, setOnlyFree] = useState(true);
  const wards = useMemo(() => [...new Set(beds.map((b) => b.ward))], [beds]);
  const types = useMemo(() => [...new Set(beds.map((b) => b.bed_type))], [beds]);
  const canPick = (b: Bed) => bedStatus(b.status).pick || (patientId != null && b.patient_id === patientId);
  const shown = beds.filter((b) => (ward === "all" || b.ward === ward) && (type === "all" || b.bed_type === type) && (!onlyFree || canPick(b) || b.id === value));
  const chosen = beds.find((b) => b.id === value);
  const sel = "h-8 rounded-full border border-line bg-canvas px-2.5 text-[12px] text-ink-2 outline-none focus:border-primary";
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="mr-1 text-[12.5px] font-medium text-ink-2">{label}</span>
        <select value={ward} onChange={(e) => setWard(e.target.value)} aria-label="Ward" className={sel}>
          <option value="all">Every ward</option>
          {wards.map((w) => <option key={w}>{w}</option>)}
        </select>
        <select value={type} onChange={(e) => setType(e.target.value)} aria-label="Bed type" className={sel}>
          <option value="all">Any bed type</option>
          {types.map((t) => <option key={t} value={t}>{t[0].toUpperCase() + t.slice(1)}</option>)}
        </select>
        <button type="button" onClick={() => setOnlyFree(!onlyFree)} aria-pressed={onlyFree}
          className={cx(sel, "inline-flex items-center gap-1", onlyFree && "border-primary/40 bg-primary-soft text-primary")}>
          <Icon name={onlyFree ? "check_box" : "check_box_outline_blank"} size={15} />Only beds I can use
        </button>
        {chosen && <button type="button" onClick={() => onChange(null)} className="ml-auto text-[12px] font-semibold text-muted hover:text-ink">Clear</button>}
      </div>
      <div className="max-h-64 space-y-2 overflow-y-auto rounded-[12px] border border-line bg-canvas p-2 scrollbar-thin">
        {wards.filter((w) => shown.some((b) => b.ward === w)).map((w) => (
          <div key={w}>
            <p className="mb-1 px-1 text-[11px] font-semibold uppercase tracking-[0.06em] text-faint">{w}</p>
            <div className="flex flex-wrap gap-1.5">
              {shown.filter((b) => b.ward === w).map((b) => {
                const st = bedStatus(b.status);
                const mine = patientId != null && b.patient_id === patientId;
                const ok = canPick(b);
                const who = !mine && b.patient_id ? patient(b.patient_id)?.full_name : null;
                return (
                  <button key={b.id} type="button" disabled={!ok} onClick={() => onChange(value === b.id ? null : b.id)} aria-pressed={value === b.id}
                    title={ok ? `${b.label}: ${st.label.toLowerCase()}, ${b.bed_type}` : `${b.label} can't be used: ${st.label.toLowerCase()}${who ? ` (${who})` : ""}`}
                    className={cx("fx-toggle flex min-h-9 items-center gap-1.5 rounded-[9px] border px-2 text-left text-[11.5px] font-semibold disabled:cursor-not-allowed",
                      st.cls, !ok && "opacity-60", value === b.id && "ring-2 ring-primary ring-offset-1 ring-offset-canvas")}>
                    {value === b.id && <Icon name="check" size={14} />}
                    <span className="font-mono">{b.label}</span>
                    <span className="font-normal opacity-80">{mine ? (b.status === "reserved" ? "held for this patient" : "current bed") : st.label.toLowerCase()}</span>
                  </button>
                );
              })}
            </div>
          </div>
        ))}
        {!shown.length && <p className="px-1 py-3 text-center text-[12.5px] text-muted">No beds match. Try every ward, or include beds in use.</p>}
      </div>
      {chosen && <p className="flex items-center gap-1.5 text-[12.5px] text-ink-2"><Icon name="bed" size={16} className="text-primary" />{chosen.ward} {chosen.label} · {chosen.bed_type} · {bedStatus(chosen.status).label.toLowerCase()}</p>}
    </div>
  );
}

/** A form of step fields. Each answer is the person's own pick; prefilled values are only a starting point. */
export function ChoiceForm({ fields, answers, onChange, disabled = false }: {
  fields: StepField[]; answers: Answers; onChange: (a: Answers) => void; disabled?: boolean;
}) {
  return (
    <div className={cx("space-y-4", disabled && "pointer-events-none opacity-60")}>
      {fields.filter((f) => visible(f, answers)).map((f) => (
        <div key={f.name}>
          <p className="mb-1.5 flex items-baseline justify-between text-[12.5px] font-medium text-ink-2">
            {f.label}{!f.required && <span className="font-normal text-faint">optional</span>}
          </p>
          <Control f={f} bare focus={false} value={answers[f.name] as Val} onChange={(v) => onChange({ ...answers, [f.name]: v })} onPicked={() => {}} />
        </div>
      ))}
    </div>
  );
}

/** One line per answer, for read-only summaries. */
export function answerLines(fields: StepField[], answers: Record<string, unknown> | null | undefined): [string, string][] {
  if (!answers) return [];
  return fields.flatMap((f) => {
    const v = answers[f.name];
    if (v == null || v === "" || (Array.isArray(v) && !v.length)) return [];
    return [[f.label, Array.isArray(v) ? v.join(", ") : String(v)] as [string, string]];
  });
}
