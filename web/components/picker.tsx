"use client";
// A tidy replacement for long native dropdowns: shows the choice with its key facts, opens a searchable list grouped
// by section, and lays every row out as labelled columns instead of one line joined with dots.
// Used for patients everywhere (patientOptions / encounterOptions below), scans and beds.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { age } from "@/lib/format";
import { DEPARTMENT_LABEL } from "@/lib/roles";
import type { Heal } from "@/lib/store";
import { Avatar, cx, Icon } from "./ui";

export interface PickOption {
  value: string; label: string; sub?: string; group?: string;
  /** Labelled facts shown as columns, e.g. [["MRN", "HEAL-1001"], ["Where", "Ward 3A · 3A-02"]]. */
  facts?: [string, React.ReactNode][];
  icon?: React.ReactNode; keywords?: string; warn?: string;
}

export function Picker({ value, onChange, options, placeholder = "Choose…", searchPlaceholder = "Type to search", empty = "Nothing to choose from yet.", allowClear = false }: {
  value: string; onChange: (v: string) => void; options: PickOption[]; placeholder?: string; searchPlaceholder?: string; empty?: string; allowClear?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [at, setAt] = useState(0);
  const [pos, setPos] = useState<{ top: number; left: number; width: number; maxH: number; up: boolean } | null>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const chosen = options.find((o) => o.value === value);

  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const shown = useMemo(() => options.filter((o) => {
    const hay = `${o.label} ${o.sub ?? ""} ${o.keywords ?? ""} ${(o.facts ?? []).map(([, v]) => (typeof v === "string" ? v : "")).join(" ")}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  }), [options, words]);
  const groups = useMemo(() => {
    const m = new Map<string, PickOption[]>();
    for (const o of shown) m.set(o.group ?? "", [...(m.get(o.group ?? "") ?? []), o]);
    return [...m.entries()];
  }, [shown]);
  const flat = groups.flatMap(([, l]) => l);

  const place = useCallback(() => {
    const r = btn.current?.getBoundingClientRect();
    if (!r) return;
    const width = Math.min(Math.max(r.width, 380), window.innerWidth - 16);
    const left = Math.min(r.left, window.innerWidth - width - 8);
    const below = window.innerHeight - r.bottom - 12, above = r.top - 12;
    const up = below < 280 && above > below;
    setPos({ top: up ? r.top - 6 : r.bottom + 6, left, width, maxH: Math.min(420, up ? above : below), up });
  }, []);
  useLayoutEffect(() => { if (open) place(); }, [open, place]);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (!pop.current?.contains(e.target as Node) && !btn.current?.contains(e.target as Node)) setOpen(false); };
    window.addEventListener("mousedown", away);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => { window.removeEventListener("mousedown", away); window.removeEventListener("resize", place); window.removeEventListener("scroll", place, true); };
  }, [open, place]);
  useEffect(() => { setAt(0); }, [q]);
  useEffect(() => { list.current?.querySelector(`[data-i="${at}"]`)?.scrollIntoView({ block: "nearest" }); }, [at]);

  const choose = (o: PickOption) => { onChange(o.value); setOpen(false); setQ(""); btn.current?.focus(); };
  let i = -1;
  return (
    <>
      <button ref={btn} type="button" aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen(!open)}
        onKeyDown={(e) => { if (e.key === "ArrowDown" && !open) { e.preventDefault(); setOpen(true); } }}
        className={cx("flex min-h-10 w-full items-center gap-2.5 rounded-[10px] border bg-surface px-2.5 py-1.5 text-left transition-colors",
          open ? "border-primary ring-2 ring-primary/10" : "border-line hover:border-line-strong")}>
        {chosen ? (
          <>
            {chosen.icon}
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium">{chosen.label}</span>
              {chosen.facts && <span className="block truncate text-caption text-muted">{chosen.facts.slice(0, 3).map(([k, v], n) => <span key={k}>{n > 0 && <span className="px-1.5 text-faint">|</span>}<span className="text-faint">{k} </span>{v}</span>)}</span>}
            </span>
          </>
        ) : <span className="flex-1 px-0.5 text-faint">{placeholder}</span>}
        {allowClear && chosen && (
          <span role="button" aria-label="Clear" onClick={(e) => { e.stopPropagation(); onChange(""); }} className="grid h-6 w-6 place-items-center rounded-full text-faint hover:bg-well hover:text-ink"><Icon name="close" size={15} /></span>
        )}
        <Icon name="unfold_more" size={18} className="shrink-0 text-faint" />
      </button>
      {open && pos && createPortal(
        <div ref={pop} role="dialog" style={{ position: "fixed", left: pos.left, width: pos.width, maxHeight: pos.maxH, ...(pos.up ? { bottom: window.innerHeight - pos.top } : { top: pos.top }) }}
          className="z-[70] flex flex-col glass overflow-hidden rounded-2xl animate-island">
          <label className="focus-ring-inset flex h-11 shrink-0 items-center gap-2 border-b border-line/70 px-3 text-muted">
            <Icon name="search" size={17} />
            <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder={searchPlaceholder}
              onKeyDown={(e) => {
                if (e.key === "ArrowDown") { e.preventDefault(); setAt((a) => Math.min(flat.length - 1, a + 1)); }
                else if (e.key === "ArrowUp") { e.preventDefault(); setAt((a) => Math.max(0, a - 1)); }
                else if (e.key === "Enter") { e.preventDefault(); if (flat[at]) choose(flat[at]); }
                else if (e.key === "Escape") { e.stopPropagation(); setOpen(false); btn.current?.focus(); }
              }}
              className="min-w-0 flex-1 bg-transparent text-body text-ink outline-none placeholder:text-faint" />
            <span className="text-caption text-faint tnum">{shown.length}</span>
          </label>
          <div ref={list} role="listbox" className="min-h-0 flex-1 overflow-y-auto p-1.5 scrollbar-thin">
            {!options.length && <p className="px-3 py-5 text-center text-muted">{empty}</p>}
            {options.length > 0 && !shown.length && <p className="px-3 py-5 text-center text-muted">Nothing matches “{q}”.</p>}
            {groups.map(([g, l]) => (
              <div key={g || "all"} className="pb-1">
                {g && <p className="flex items-center justify-between px-2.5 pt-2 pb-1 text-caption font-semibold uppercase tracking-[0.06em] text-faint">{g}<span className="tnum">{l.length}</span></p>}
                {l.map((o) => {
                  i += 1; const me = i;
                  return (
                    <button key={o.value} type="button" data-i={me} role="option" aria-selected={o.value === value}
                      onMouseEnter={() => setAt(me)} onClick={() => choose(o)}
                      className={cx("flex w-full items-center gap-3 rounded-[11px] px-2.5 py-2 text-left transition-colors", at === me ? "bg-primary/12" : "hover:bg-ink/[0.04]")}>
                      {o.icon}
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-2">
                          <span className="truncate font-medium">{o.label}</span>
                          {o.sub && <span className="shrink-0 text-caption text-muted">{o.sub}</span>}
                          {o.warn && <span className="inline-flex min-w-0 items-start gap-0.5 rounded-[6px] bg-critical-bg px-1.5 text-caption font-semibold whitespace-normal text-critical"><Icon name="warning" size={11} className="mt-[3px] shrink-0" />{o.warn}</span>}
                        </span>
                        {o.facts && (
                          <span className="mt-0.5 grid grid-cols-3 gap-x-3 text-caption">
                            {o.facts.slice(0, 3).map(([k, v]) => (
                              <span key={k} className="min-w-0 truncate"><span className="text-faint">{k} </span><span className="text-ink-2">{v}</span></span>
                            ))}
                          </span>
                        )}
                      </span>
                      {o.value === value && <Icon name="check" size={18} className="shrink-0 text-primary" />}
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}

const where = (h: Heal, patientId: number) => {
  const e = h.encounterOf(patientId);
  const b = h.bed(e?.bed_id);
  return { e, place: b ? `${b.ward} · ${b.label}` : e ? DEPARTMENT_LABEL[e.department] ?? e.department : null };
};
/** Every allergy, never the first two: a hidden one is the one that hurts someone. */
const allergyWarn = (a: string[]) => (a.length ? a.join(", ") : undefined);

/** Every patient, those in hospital first, grouped by where they are. `extra` adds facts (e.g. weight, eGFR). */
export function patientOptions(h: Heal, extra?: "dosing"): PickOption[] {
  return h.patients.map((p) => {
    const { e, place } = where(h, p.id);
    const facts: [string, React.ReactNode][] = extra === "dosing"
      ? [["MRN", p.mrn], ["Weight", p.weight_kg ? `${p.weight_kg} kg` : "–"], ["eGFR", p.egfr ?? "–"]]
      : [["MRN", p.mrn], ["Bed", h.bed(e?.bed_id)?.label ?? (e ? "No bed yet" : "–")], ["Complaint", e?.chief_complaint ?? "–"]];
    return { value: String(p.id), label: p.full_name, sub: `${age(p.date_of_birth)}${p.sex}`, group: place ? (e && h.bed(e.bed_id) ? h.bed(e.bed_id)!.ward : DEPARTMENT_LABEL[e!.department] ?? "In hospital") : "Not in hospital",
      facts, icon: <Avatar name={p.full_name} size={30} />, keywords: `${p.mrn} ${place ?? ""} ${e?.chief_complaint ?? ""}`, warn: allergyWarn(p.allergies) };
  }).sort((a, b) => Number(a.group === "Not in hospital") - Number(b.group === "Not in hospital") || (a.group ?? "").localeCompare(b.group ?? "") || a.label.localeCompare(b.label));
}

/** Patients in hospital now; the value is the visit (encounter) id. */
export function encounterOptions(h: Heal): PickOption[] {
  return h.encounters.filter((e) => e.status !== "discharged").map((e) => {
    const p = h.patient(e.patient_id);
    const b = h.bed(e.bed_id);
    return { value: String(e.id), label: p?.full_name ?? `Visit ${e.id}`, sub: p ? `${age(p.date_of_birth)}${p.sex}` : undefined,
      group: b ? b.ward : DEPARTMENT_LABEL[e.department] ?? e.department,
      facts: [["MRN", p?.mrn ?? "–"], ["Bed", b?.label ?? "None yet"], ["Complaint", e.chief_complaint ?? "–"]] as [string, React.ReactNode][],
      icon: <Avatar name={p?.full_name ?? "?"} size={30} />, keywords: `${p?.mrn ?? ""} ${e.status}`, warn: p ? allergyWarn(p.allergies) : undefined };
  }).sort((a, b) => (a.group ?? "").localeCompare(b.group ?? "") || a.label.localeCompare(b.label));
}
