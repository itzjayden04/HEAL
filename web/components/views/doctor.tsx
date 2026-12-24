"use client";
// Diagnosis and prescription for every doctor. The doctor writes down their own thinking first; HEAL then shows its
// view from the same facts, side by side. Second opinion only: the doctor decides, and anything that counts is signed.
import { useMemo, useRef, useState } from "react";
import { ApiError, post } from "@/lib/api";
import { useHeal } from "@/lib/store";
import { useApi } from "@/lib/useApi";
import type { Drug, GeneResult, Note, Patient, StepField } from "@/lib/types";
import { AllergyTag } from "../genes";
import { NoteSheet } from "../notes";
import { Sheet } from "../overlay";
import { encounterOptions, Picker, type PickOption } from "../picker";
import { Button, Chip, ChipField, cx, ErrorNote, Icon, inputCls, Pill } from "../ui";
import { AddOther, Control } from "./steps";

interface Pres { key: string; label: string; symptoms: string[]; signs: string[]; results: string[]; diagnoses: string[] }
interface Catalogue { presentations: Pres[]; vital_findings: string[]; frequencies: string[] }
interface Ranked { name: string; score: number; fit: number; likelihood: "high" | "medium" | "low"; cant_miss: boolean; for: string[]; against: string[]; tests: string[] }
interface DxResult {
  presentation: string; patient: string; findings: string[]; from_record: string[]; other_findings?: string[]; onset?: string | null; mine: string[]; ranked: Ranked[]; verdict: string;
  tone: "ok" | "info" | "warn"; cant_miss_not_listed: string[]; heal_also_considers: string[]; tests: string[]; commentary: string | null;
  advisory: string; note_id?: number; title?: string; body?: string;
}

const field = (name: string, label: string, type: StepField["type"], options: string[] = [], other = false): StepField =>
  ({ name, label, type, options, required: false, unit: null, min: null, max: null, chips: [], prefill: null, other });
const ONSET = ["Minutes (sudden)", "Hours", "1–3 days", "4–7 days", "Over a week"];
const uniq = (xs: string[]) => [...new Set(xs)];

/** The findings of several presentations, one block each, without repeating a finding already shown above. */
function Grouped({ groups, value, onChange, otherLabel }: { groups: { label: string; options: string[] }[]; value: string[]; onChange: (v: string[]) => void; otherLabel: string }) {
  const seen = new Set<string>();
  const blocks = groups.map((g) => { const opts = g.options.filter((o) => !seen.has(o)); opts.forEach((o) => seen.add(o)); return { ...g, options: opts }; }).filter((g) => g.options.length);
  const known = new Set(blocks.flatMap((b) => b.options));
  const typed = value.filter((v) => !known.has(v));
  return (
    <div className="space-y-4">
      <p className="text-caption font-medium text-muted tnum">{value.length ? `${value.length} ticked` : "Tick all that apply"}{value.length > 0 && <button type="button" onClick={() => onChange([])} className="ml-2 font-semibold text-primary hover:underline">Clear</button>}</p>
      {blocks.map((b) => (
        <div key={b.label}>
          {blocks.length > 1 && <p className="mb-1.5 text-caption font-semibold uppercase tracking-[0.06em] text-faint">{b.label}</p>}
          <Control f={field(b.label, b.label, "multi", b.options)} value={value.filter((v) => b.options.includes(v))}
            onChange={(x) => onChange([...value.filter((v) => !b.options.includes(v)), ...((x as string[]) ?? [])])} onPicked={() => {}} bare />
        </div>
      ))}
      <div>
        <p className="mb-1.5 text-caption font-semibold uppercase tracking-[0.06em] text-faint">{otherLabel}</p>
        <div className="flex flex-wrap gap-2">
          {typed.map((t) => (
            <span key={t} className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-primary bg-primary/12 px-3 py-1.5 text-body font-medium">
              <Icon name="check_circle" size={16} fill className="text-primary" />{t}
              <button type="button" aria-label={`Remove ${t}`} onClick={() => onChange(value.filter((v) => v !== t))} className="text-faint hover:text-ink"><Icon name="close" size={15} /></button>
            </span>
          ))}
          <AddOther label={`Add ${otherLabel.toLowerCase()}`} onAdd={(t) => !value.includes(t) && onChange([...value, t])} />
        </div>
        <p className="mt-1.5 text-caption text-faint">Typed findings go in the note. HEAL’s table can’t weigh them, so they don’t move its ranking.</p>
      </div>
    </div>
  );
}
const same = (a: string, b: string) => { const x = a.toLowerCase().replace(/[^a-z]/g, ""), y = b.toLowerCase().replace(/[^a-z]/g, ""); return !!x && !!y && (x === y || x.includes(y) || y.includes(x)); };
const TONE = { ok: "border-ok-line bg-ok-bg text-ok", info: "border-t1-line bg-t1-bg text-t1", warn: "border-t2-line bg-t2-bg text-t2", block: "border-critical-line bg-critical-bg text-critical" };

function Rail({ labels, at, done, onPick }: { labels: string[]; at: number; done: (i: number) => boolean; onPick: (i: number) => void }) {
  return (
    <div className="sticky -top-px z-10 -mx-5 mb-4 border-b border-line/70 bg-canvas px-5 pb-3">
      <div className="h-1 overflow-hidden rounded-full bg-well"><div className="h-full rounded-full bg-primary transition-[width] duration-500" style={{ width: `${(at / (labels.length - 1)) * 100}%` }} /></div>
      <ol className="mt-2.5 flex gap-1 overflow-x-auto pb-0.5 scrollbar-thin">
        {labels.map((l, i) => (
          <li key={l}><button onClick={() => onPick(i)} className={cx("whitespace-nowrap rounded-full px-2.5 py-1 text-caption font-semibold",
            at === i ? "bg-primary text-on-primary" : done(i) ? "bg-primary/12 text-primary" : "bg-well text-muted")}>{i + 1}. {l}</button></li>
        ))}
      </ol>
    </div>
  );
}

function Nav({ onBack, onNext, nextLabel = "Next", disabled, icon = "arrow_forward" }: { onBack?: () => void; onNext: () => void; nextLabel?: string; disabled?: boolean; icon?: string }) {
  return (
    <div className="mt-6 flex items-center gap-2">
      {onBack && <Button icon="arrow_back" onClick={onBack}>Back</Button>}
      <span className="flex-1" />
      <Button variant="primary" icon={icon} disabled={disabled} onClick={onNext}>{nextLabel}</Button>
    </div>
  );
}

// ================================================================ diagnosis
export function DiagnosisSheet({ agent, onClose, onPrescribe }: { agent: string; onClose: () => void; onPrescribe: (encounter: string, diagnosis: string) => void }) {
  const h = useHeal();
  const { data: cat } = useApi<Catalogue>("/api/doctor/presentations");
  const [at, setAt] = useState(0);
  const [enc, setEnc] = useState("");
  const [pres, setPres] = useState<string[]>([]);
  const [onset, setOnset] = useState<string | undefined>();
  const [sym, setSym] = useState<string[]>([]);
  const [signs, setSigns] = useState<string[]>([]);
  const [results, setResults] = useState<string[]>([]);
  const [dx, setDx] = useState<string | undefined>();
  const [other, setOther] = useState("");
  const [diffs, setDiffs] = useState<string[]>([]);
  const [aside, setAside] = useState<string[]>([]);
  const [res, setRes] = useState<DxResult | null>(null);
  const [note, setNote] = useState<Note | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const picked = (cat?.presentations ?? []).filter((x) => pres.includes(x.key));
  const p = picked.length ? {
    label: picked.map((x) => x.label).join(" + "),
    symptoms: uniq(picked.flatMap((x) => x.symptoms)), signs: uniq(picked.flatMap((x) => x.signs)), results: uniq(picked.flatMap((x) => x.results)),
    diagnoses: uniq(picked.flatMap((x) => x.diagnoses)),
  } : undefined;
  const fromChart = useMemo(() => {
    const v = h.encounters.find((e) => String(e.id) === enc)?.vitals ?? {};
    return [(v.hr ?? 0) > 100 && "Heart rate over 100", (v.temp ?? 0) >= 38 && "Temperature 38 or more", v.spo2 && v.spo2 < 94 && "SpO2 under 94%",
      v.sbp && v.sbp < 90 && "Systolic BP under 90", (v.rr ?? 0) > 22 && "Respiratory rate over 22"].filter(Boolean) as string[];
  }, [h.encounters, enc]);
  const known = new Set([...(p?.symptoms ?? []), ...(p?.signs ?? []), ...(p?.results ?? [])]);
  const findings = [...sym, ...signs, ...results];
  const options = useMemo(() => encounterOptions(h), [h]);
  const mine = dx === "Something else" ? other.trim() : dx ?? "";
  const labels = ["Patient", "Presentation", "Symptoms", "Examination", "Results", "Your diagnosis", "Your differentials", "Compare"];
  const done = (i: number) => [!!enc, pres.length > 0, sym.length > 0, signs.length > 0, results.length > 0, !!mine, diffs.length > 0, !!res][i];

  const runSeq = useRef(0);
  async function compare(file = false) {
    const n = ++runSeq.current;
    setBusy(true); setErr(null);
    try {
      const r = await post<{ result: DxResult }>(`/api/agents/${agent}/tools/doctor.diagnosis_compare`, { args: {
        encounter_id: Number(enc), presentations: pres, findings: findings.filter((x) => known.has(x)), other_findings: findings.filter((x) => !known.has(x)),
        onset, my_diagnosis: mine, my_differentials: diffs, set_aside: aside, file_note: file } });
      if (n !== runSeq.current) return; // the doctor changed something while this was in flight
      setRes(r.result); setAt(7);
      if (file && r.result.note_id) {
        setNote({ id: r.result.note_id, title: r.result.title ?? "", body: r.result.body ?? "", encounter_id: Number(enc), kind: "diagnosis_compare",
          drafted_by_agent: agent, requested_by: null, status: "draft", signed_by: null, signed_at: null, created_at: new Date().toISOString() });
      }
    } catch (e) { if (n === runSeq.current) setErr((e as Error).message); } finally { if (n === runSeq.current) setBusy(false); }
  }

  if (note) return <NoteSheet key={note.id} note={note} onClose={() => setNote(null)} />;
  const multi = (label: string, opts: string[], v: string[], set: (x: string[]) => void) => (
    <Control f={field(label, label, "multi", opts)} value={v} onChange={(x) => set((x as string[]) ?? [])} onPicked={() => {}} bare />
  );
  return (
    <Sheet open onClose={onClose} width={680} title="Diagnosis: compare my thinking" subtitle="Write down what you think first. Then see HEAL's view of the same findings, side by side.">
      <Rail labels={labels} at={at} done={done} onPick={(i) => (i <= 1 || pres.length > 0) && setAt(i)} />
      {!cat ? <p className="text-muted">Loading…</p> : at === 0 ? (
        <section className="animate-rise space-y-3">
          <h3 className="text-heading font-bold tracking-[-0.02em]">Which patient?</h3>
          {/* A new patient clears everything that came from the last one: no verdict, no findings, no set-aside vitals. */}
          <Picker value={enc} onChange={(v) => {
            if (v !== enc) { setRes(null); setNote(null); setSym([]); setSigns([]); setResults([]); setAside([]); setDx(undefined); setOther(""); setDiffs([]); setOnset(undefined); }
            setEnc(v); if (v) setAt(1);
          }} options={options} placeholder="Choose a patient in hospital…" />
          <p className="text-body text-muted">Abnormal charted vitals start ticked as findings, for example a heart rate over 100. You can untick them.</p>
          <Nav onNext={() => setAt(1)} disabled={!enc} />
        </section>
      ) : at === 1 ? (
        <section className="animate-rise">
          <h3 className="text-heading font-bold tracking-[-0.02em]">What is the presentation?</h3>
          <p className="mt-1 mb-4 text-body text-muted">Pick every one that applies, for example chest pain with shortness of breath. HEAL ranks the diagnoses of all of them together.</p>
          <Control bare f={field("p", "Presentation", "multi", cat.presentations.map((x) => x.label))} value={picked.map((x) => x.label)}
            onChange={(v) => {
              const keys = cat.presentations.filter((x) => ((v as string[]) ?? []).includes(x.label)).map((x) => x.key);
              const keep = cat.presentations.filter((x) => keys.includes(x.key));
              const ok = (xs: string[], pick: (q: Pres) => string[]) => xs.filter((x) => keep.some((q) => pick(q).includes(x)) || !cat.presentations.some((q) => pick(q).includes(x)));
              setSym((xs) => ok(xs, (q) => q.symptoms)); setSigns((xs) => ok(xs, (q) => q.signs)); setResults((xs) => ok(xs, (q) => q.results));
              if (dx && !keep.some((q) => q.diagnoses.includes(dx)) && dx !== "Something else") setDx(undefined);
              setDiffs((xs) => xs.filter((d) => keep.some((q) => q.diagnoses.includes(d)))); setRes(null); setPres(keys);
            }} onPicked={() => {}} />
          <Nav onBack={() => setAt(0)} onNext={() => setAt(2)} disabled={!pres.length} />
        </section>
      ) : p && at === 2 ? (
        <section className="animate-rise space-y-5">
          <h3 className="text-heading font-bold tracking-[-0.02em]">Symptoms</h3>
          <div>
            <p className="mb-1.5 text-caption font-semibold uppercase tracking-[0.06em] text-faint">When did it start?</p>
            <Control f={field("onset", "Onset", "choice", ONSET)} value={onset} onChange={(v) => setOnset(v as string | undefined)} onPicked={() => {}} bare />
          </div>
          <Grouped groups={picked.map((x) => ({ label: x.label, options: x.symptoms }))} value={sym} onChange={(v) => { setSym(v); setRes(null); }} otherLabel="Another symptom" />
          {fromChart.length > 0 && (
            <ChipField label="From the chart" hint="Counted as findings. Untick any you don't think belong, for example a fast pulse from pain.">
              {fromChart.map((f) => <Chip key={f} on={!aside.includes(f)} onClick={() => { setAside(aside.includes(f) ? aside.filter((x) => x !== f) : [...aside, f]); setRes(null); }}>
                <span className="inline-flex items-center gap-1.5"><Icon name="monitor_heart" size={15} />{f}</span></Chip>)}
            </ChipField>
          )}
          <Nav onBack={() => setAt(1)} onNext={() => setAt(3)} />
        </section>
      ) : p && at === 3 ? (
        <section className="animate-rise"><h3 className="mb-4 text-heading font-bold tracking-[-0.02em]">On examination</h3>
          <Grouped groups={picked.map((x) => ({ label: x.label, options: x.signs }))} value={signs} onChange={(v) => { setSigns(v); setRes(null); }} otherLabel="Another sign" />
          <Nav onBack={() => setAt(2)} onNext={() => setAt(4)} /></section>
      ) : p && at === 4 ? (
        <section className="animate-rise"><h3 className="mb-4 text-heading font-bold tracking-[-0.02em]">Results so far</h3>
          <Grouped groups={picked.map((x) => ({ label: x.label, options: x.results }))} value={results} onChange={(v) => { setResults(v); setRes(null); }} otherLabel="Another result" />
          <p className="mt-2 text-caption text-muted">Leave blank if nothing is back yet.</p><Nav onBack={() => setAt(3)} onNext={() => setAt(5)} /></section>
      ) : p && at === 5 ? (
        <section className="animate-rise">
          <h3 className="mb-4 text-heading font-bold tracking-[-0.02em]">Your working diagnosis</h3>
          <Control bare f={field("d", "Diagnosis", "choice", [...p.diagnoses, "Something else"])} value={dx} onChange={(v) => { setDx(v as string | undefined); setRes(null); }}
            onPicked={() => { /* stay: "Something else" needs typing */ }} />
          {dx === "Something else" && <input autoFocus value={other} onChange={(e) => { setOther(e.target.value); setRes(null); }} placeholder="Your diagnosis" className={cx(inputCls, "mt-3 h-11")} />}
          <Nav onBack={() => setAt(4)} onNext={() => setAt(6)} disabled={!mine} />
        </section>
      ) : p && at === 6 ? (
        <section className="animate-rise">
          <h3 className="mb-4 text-heading font-bold tracking-[-0.02em]">What else are you considering?</h3>
          {multi("x", p.diagnoses.filter((d) => d !== dx), diffs, (v) => { setDiffs(v); setRes(null); })}
          {err && <div className="mt-3"><ErrorNote error={err} /></div>}
          <Nav onBack={() => setAt(5)} onNext={() => compare()} nextLabel={busy ? "Comparing…" : "Compare with HEAL"} icon="compare_arrows" disabled={busy || !mine} />
        </section>
      ) : res ? (
        <section className="animate-rise space-y-4">
          <div className={cx("rounded-card border p-3.5", TONE[res.tone])}>
            <p className="flex items-start gap-2 font-semibold"><Icon name={res.tone === "ok" ? "handshake" : res.tone === "warn" ? "compare_arrows" : "info"} size={19} />{res.verdict}</p>
            {res.commentary && <p className="mt-1.5 text-body text-ink-2"><Icon name="auto_awesome" size={14} className="mr-1 align-[-2px]" />{res.commentary}</p>}
          </div>
          <div className="grid gap-3 md:grid-cols-[1fr_1.618fr]">
            <div className="rounded-card bg-surface p-3.5 shadow-card">
              <p className="mb-2 text-caption font-semibold uppercase tracking-[0.06em] text-faint">Your thinking</p>
              <p className="font-semibold">{res.mine[0]}</p>
              {res.mine.length > 1 && <ul className="mt-2 space-y-1 text-body text-ink-2">{res.mine.slice(1).map((m) => <li key={m}>· {m}</li>)}</ul>}
              <p className="mt-3 text-caption font-semibold uppercase tracking-[0.06em] text-faint">From</p>
              <p className="text-body text-muted">{res.presentation}{res.onset ? `, onset ${res.onset.toLowerCase()}` : ""}</p>
              <p className="mt-1 text-body text-muted">{res.findings.join("; ") || "No findings ticked"}</p>
              {(res.other_findings?.length ?? 0) > 0 && <p className="mt-1 text-caption text-faint">Also noted (not ranked): {res.other_findings!.join(", ")}</p>}
              {res.from_record.length > 0 && <p className="mt-1 text-caption text-faint">Added from charted vitals: {res.from_record.join(", ")}</p>}
            </div>
            <div className="rounded-card bg-surface p-3.5 shadow-card">
              <p className="mb-2 text-caption font-semibold uppercase tracking-[0.06em] text-faint">HEAL’s ranking from the same findings</p>
              <ol className="space-y-2.5">
                {res.ranked.filter((r) => r.score > 0).slice(0, 5).map((r, i) => {
                  const yours = res.mine.some((m) => same(m, r.name));
                  return (
                    <li key={r.name}>
                      <div className="flex items-center gap-2 text-body">
                        <span className="w-4 text-faint tnum">{i + 1}</span>
                        <span className={cx("min-w-0 flex-1 truncate font-medium", yours && "text-primary")}>{r.name}</span>
                        {r.cant_miss && <Pill tone="critical">can’t miss</Pill>}
                        {yours && <Pill tone="ok" icon="check">yours</Pill>}
                      </div>
                      <div className="mt-1 ml-6 h-1.5 overflow-hidden rounded-full bg-well">
                        <div className="h-full rounded-full" style={{ width: `${Math.max(6, r.fit * 100)}%`, background: r.likelihood === "high" ? "var(--c-primary)" : r.likelihood === "medium" ? "var(--c-orange)" : "var(--c-gray)" }} />
                      </div>
                      {r.for.length > 0 && <p className="mt-0.5 ml-6 text-caption text-muted">For: {r.for.join(", ")}{r.against.length ? ` · Against: ${r.against.join(", ")}` : ""}</p>}
                    </li>
                  );
                })}
                {!res.ranked.some((r) => r.score > 0) && <li className="text-body text-muted">Tick more findings for HEAL to rank.</li>}
              </ol>
            </div>
          </div>
          {res.cant_miss_not_listed.length > 0 && (
            <div className="rounded-card border border-critical-line bg-critical-bg p-3.5 text-critical">
              <p className="font-semibold">Can’t-miss diagnoses not on your list</p>
              <p className="mt-0.5 text-body">{res.cant_miss_not_listed.join(", ")}. Worth ruling out before you settle.</p>
            </div>
          )}
          {res.tests.length > 0 && (
            <div className="rounded-card bg-surface p-3.5 shadow-card">
              <p className="mb-1.5 text-caption font-semibold uppercase tracking-[0.06em] text-faint">Tests that would separate the top options</p>
              <div className="flex flex-wrap gap-1.5">{res.tests.map((t) => <span key={t} className="rounded-full bg-well px-2.5 py-1 text-caption">{t}</span>)}</div>
            </div>
          )}
          <p className="text-caption text-faint">{res.advisory}</p>
          <div className="flex flex-wrap gap-2">
            <Button icon="edit" onClick={() => setAt(2)}>Change findings</Button>
            <Button icon="draw" disabled={busy} onClick={() => compare(true)}>File as a draft note</Button>
            <span className="flex-1" />
            <Button variant="primary" icon="prescriptions" onClick={() => onPrescribe(enc, res.mine[0])}>Prescribe for this</Button>
          </div>
        </section>
      ) : null}
    </Sheet>
  );
}

// ================================================================ prescription
interface Line { key: string; drug: string; dose: string; route: string; frequency: string; days: string }
interface GeneFinding { rule_id: string; gene: string; result: string; severity: "block" | "warn" | "info"; message: string; alternatives: string[]; guideline: string }
interface Checked { drug: string; verdict: "ok" | "info" | "warn" | "block" | "unknown" | "incomplete"; flags: string[]; genes?: GeneFinding[]; heal?: { dose: number | null; unit: string; route: string; frequency: string; steps: string[] } | null; per_day?: number }
interface RxResult { patient: string; weight_kg: number | null; egfr: number | null; allergies: string[]; lines: Checked[]; across: string[]; usual_for_diagnosis: string[]; usual_not_prescribed: string[]; verdict: string; advisory: string; approval_ids?: number[] }
const VERDICT: Record<string, { label: string; tone: keyof typeof TONE; icon: string }> = {
  ok: { label: "Matches", tone: "ok", icon: "check_circle" }, info: { label: "Check", tone: "info", icon: "info" }, warn: { label: "Differs", tone: "warn", icon: "warning" },
  block: { label: "Blocked", tone: "block", icon: "block" }, unknown: { label: "Not in formulary", tone: "info", icon: "help" }, incomplete: { label: "Incomplete", tone: "info", icon: "edit" },
};
let lineSeq = 0;
const blank = (): Line => ({ key: `l${lineSeq++}`, drug: "", dose: "", route: "", frequency: "", days: "" });
/** Fictional lab reports for the sample patients (api/app/pgx_demo.py), served from web/public/samples. */
const SAMPLE_REPORT: Record<string, string> = {
  "HEAL-PGX1": "genotype-nur-izzati.pdf", "HEAL-PGX2": "genotype-lee-chee-keong.pdf", "HEAL-PGX3": "genotype-kumaresan.pdf",
};
const geneLabel = (g: GeneResult) => [g.gene, g.diplotype, g.result].filter(Boolean).join(" ");
/** A result that changes prescribing: an HLA risk allele carried, or a non-normal phenotype. */
const geneRisk = (g: GeneResult) => g.gene.startsWith("HLA-") ? g.result === "positive" : !/^normal\b/.test(g.result);
interface GenotypeFile { name: string; mime: string | null; data: string }
const dataUrl = (f: File) => new Promise<string>((ok, bad) => {
  const r = new FileReader();
  r.onload = () => ok(String(r.result)); r.onerror = () => bad(new Error("Couldn't open that file"));
  r.readAsDataURL(f);
});

/** The patient's gene results, and a button to read more from a lab report (PDF, photo or text). */
function GeneStrip({ pat, onSaved }: { pat: Patient; onSaved: () => void }) {
  const { go } = useHeal();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  // A report that would replace a result that changes prescribing with one that doesn't is never saved quietly:
  // the server refuses it, and the person reads what would change and says yes or no. The question stays on screen.
  const [replace, setReplace] = useState<{ file: GenotypeFile; why: string } | null>(null);
  const genes = pat.pgx ?? [];
  async function send(file: GenotypeFile, confirm: boolean) {
    setBusy(true); setErr(null);
    try {
      await post(`/api/patients/${pat.id}/genotype`, { ...file, confirm_replace: confirm });
      setReplace(null);
      onSaved();
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) setReplace({ file, why: e.message });
      else { setReplace(null); setErr((e as Error).message); }
    } finally { setBusy(false); }
  }
  async function upload(f: File) {
    const file: GenotypeFile = { name: f.name, mime: f.type || null, data: await dataUrl(f) };
    if (input.current) input.current.value = "";
    await send(file, false);
  }
  return (
    <div className="space-y-1.5 rounded-[12px] bg-well px-3 py-2 text-body">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="mr-1 inline-flex items-center gap-1 text-muted"><Icon name="genetics" size={15} />Genes</span>
        {genes.length === 0 && <span className="text-ink-2">none on record</span>}
        {genes.map((g) => (
          <span key={g.gene} title={g.source ? `From ${g.source}` : undefined}
            className={cx("rounded-full border px-2 py-0.5 text-caption font-semibold", geneRisk(g) ? TONE.block : "border-line bg-surface text-ink-2")}>{geneLabel(g)}</span>
        ))}
        {SAMPLE_REPORT[pat.mrn] && (
          <a href={`/samples/${SAMPLE_REPORT[pat.mrn]}`} target="_blank" rel="noreferrer" className="ml-auto text-muted hover:text-primary hover:underline"
            title="A fictional lab report for this sample patient. Download it, then add it here.">Sample report</a>
        )}
        <button onClick={() => input.current?.click()} disabled={busy}
          className={cx(!SAMPLE_REPORT[pat.mrn] && "ml-auto", "inline-flex items-center gap-1 font-semibold text-primary hover:underline disabled:opacity-50")}>
          <Icon name="upload_file" size={15} />{busy ? "Reading…" : "Add genotype report"}
        </button>
        <input ref={input} type="file" accept="application/pdf,image/*,.txt" className="hidden"
          onChange={(e) => { const f = e.target.files?.[0]; if (f) upload(f); }} />
      </div>
      {err && <p className="text-critical">{err}</p>}
      {replace && (
        <div role="alert" className="space-y-2 rounded-[10px] border border-critical-line bg-critical-bg px-3 py-2.5">
          <p className="flex items-start gap-2 font-semibold text-critical">
            <Icon name="warning" size={16} className="mt-px shrink-0" fill />
            <span>{replace.why}</span>
          </p>
          <p className="text-ink-2">
            A result that changes prescribing would be replaced by one that does not. Read both reports first:
            the safety checks for {pat.full_name} change with it.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" icon="swap_horiz" disabled={busy} onClick={() => send(replace.file, true)}>
              {busy ? "Saving…" : `Replace it with ${replace.file.name}`}
            </Button>
            <Button variant="ghost" disabled={busy} onClick={() => setReplace(null)}>Keep what is on record</Button>
          </div>
        </div>
      )}
      {genes.length > 0 && (
        <button onClick={() => go("patient", pat.id)} className="inline-flex items-center gap-1 text-muted hover:text-primary hover:underline">
          <Icon name="genetics" size={14} />Precision review: options, risk and patients like this one
        </button>
      )}
    </div>
  );
}

export function PrescriptionSheet({ agent, onClose, start }: { agent: string; onClose: () => void; start?: { encounter: string; diagnosis: string } }) {
  const h = useHeal();
  const { data: drugs } = useApi<Drug[]>("/api/formulary");
  const { data: cat } = useApi<Catalogue>("/api/doctor/presentations");
  const [enc, setEnc] = useState(start?.encounter ?? "");
  const [diagnosis, setDiagnosis] = useState(start?.diagnosis ?? "");
  const [lines, setLines] = useState<Line[]>([blank()]);
  // The verdicts are kept with the exact lines they were asked about, matched by key, never by position.
  const [res, setRes] = useState<(RxResult & { keys: string[] }) | null>(null);
  const [sent, setSent] = useState<number[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const runSeq = useRef(0);
  const options = useMemo(() => encounterOptions(h), [h]);
  const drugOptions: PickOption[] = (drugs ?? []).map((d) => ({ value: d.name, label: d.name, group: d.drug_class,
    facts: [["Route", d.route], ["Usual", d.frequency], ["Max a day", d.max_daily_dose ? `${d.max_daily_dose} ${d.unit}` : "–"]] }));
  const diagnoses = [...new Set((cat?.presentations ?? []).flatMap((p) => p.diagnoses))].sort();
  const enc0 = h.encounters.find((e) => String(e.id) === enc);
  const pat = enc0 ? h.patient(enc0.patient_id) : undefined;
  const set = (k: string, patch: Partial<Line>) => { setLines((ls) => ls.map((l) => (l.key === k ? { ...l, ...patch } : l))); setRes(null); };
  const ready = !!enc && lines.some((l) => l.drug && l.dose);
  // The server leaves out any line it cannot dose, so a medicine must never be sent while its verdict is unclear.
  const held = (res?.lines ?? []).filter((c) => c.verdict === "incomplete" || c.verdict === "unknown");
  const holdReason = !res ? "Check it with HEAL first."
    : res.verdict === "block" ? "One medicine is blocked. Change it before you send."
    : held.length ? `${held.map((c) => c.drug).join(", ")} ${held.length === 1 ? "has no complete dose" : "have no complete dose"}. Finish ${held.length === 1 ? "it" : "them"} or take ${held.length === 1 ? "it" : "them"} out, or ${held.length === 1 ? "it" : "they"} will be left out of what you sign.`
    : "";

  async function run(send: boolean) {
    const n = ++runSeq.current;
    setBusy(true); setErr(null);
    try {
      const asked = lines.filter((l) => l.drug);
      const body = asked.map((l) => ({ drug: l.drug, dose: l.dose === "" ? null : Number(l.dose), route: l.route || undefined, frequency: l.frequency || undefined, days: l.days ? Number(l.days) : undefined }));
      const r = await post<{ result: RxResult & { approval_ids?: number[] } }>(`/api/agents/${agent}/tools/doctor.prescription_compare`, { args: { encounter_id: Number(enc), lines: body, diagnosis, send } });
      if (n !== runSeq.current) return; // the doctor changed a line while this was in flight
      setRes({ ...r.result, keys: asked.map((l) => l.key) });
      if (send) { setSent(r.result.approval_ids ?? []); h.reload(); }
    } catch (e) { if (n === runSeq.current) setErr((e as Error).message); } finally { if (n === runSeq.current) setBusy(false); }
  }

  return (
    <Sheet open onClose={onClose} width={760} title="Prescription: compare my plan" subtitle="Write your prescription. HEAL checks each line for this patient. You sign it; pharmacy verifies.">
      {sent ? (
        <div className="space-y-3 rounded-card border border-t2-line bg-t2-bg/60 p-4 animate-rise">
          <p className="flex items-center gap-1.5 font-semibold text-t2"><Icon name="front_hand" size={18} fill /> {sent.length} order{sent.length === 1 ? "" : "s"} waiting for your signature.</p>
          <p className="text-ink-2">Nothing is given until you sign. After that, pharmacy verifies each one.</p>
          <div className="flex gap-2"><Button variant="primary" icon="task_alt" onClick={() => { onClose(); h.go("approvals"); }}>Sign now</Button><Button onClick={onClose}>Later</Button></div>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div><p className="mb-1 text-caption font-medium text-ink-2">Patient</p><Picker value={enc} onChange={(v) => { setEnc(v); setRes(null); }} options={options} placeholder="Choose a patient…" /></div>
            <div><p className="mb-1 text-caption font-medium text-ink-2">For (optional)</p>
              <Picker value={diagnosis} onChange={(v) => { setDiagnosis(v); setRes(null); }} allowClear placeholder="Working diagnosis…"
                options={[...(diagnosis && !diagnoses.includes(diagnosis) ? [diagnosis] : []), ...diagnoses].map((d) => ({ value: d, label: d }))} /></div>
          </div>
          {pat && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 rounded-[12px] bg-well px-3 py-2 text-body">
              <span><span className="text-muted">Weight </span>{pat.weight_kg == null ? "not recorded" : `${pat.weight_kg} kg`}</span>
              <span><span className="text-muted">Kidneys </span>{pat.egfr == null ? "not recorded" : `eGFR ${pat.egfr}`}</span>
              <AllergyTag p={pat} />
            </div>
          )}
          {pat && <GeneStrip key={pat.id} pat={pat} onSaved={() => { setRes(null); h.reload(); }} />}
          <ul className="space-y-2.5">
            {lines.map((l, i) => {
              const d = drugs?.find((x) => x.name === l.drug);
              // Matched to the line it was asked about, so removing a line never slides a verdict onto its neighbour.
              const at = res ? res.keys.indexOf(l.key) : -1;
              const c = at >= 0 ? res!.lines[at] : undefined;
              const gene = c?.genes?.find((g) => g.severity !== "info");
              const v = c ? (gene && gene.severity === c.verdict
                ? { label: c.verdict === "block" ? "Blocked by genes" : "Gene warning", tone: c.verdict as keyof typeof TONE, icon: "genetics" }
                : VERDICT[c.verdict]) : null;
              return (
                <li key={l.key} className={cx("rounded-card bg-surface p-3 shadow-card", v && `border ${TONE[v.tone].split(" ")[0]}`)}>
                  <div className="flex items-center gap-2">
                    <span className="text-caption font-semibold text-faint tnum">{i + 1}</span>
                    <div className="min-w-0 flex-1"><Picker value={l.drug} onChange={(x) => { const dd = drugs?.find((y) => y.name === x); set(l.key, { drug: x, route: dd?.route ?? "", frequency: dd?.frequency ?? "" }); }} options={drugOptions} placeholder="Medicine from the formulary…" /></div>
                    {lines.length > 1 && <button aria-label={`Remove ${l.drug || `line ${i + 1}`}`} onClick={() => { setLines(lines.filter((x) => x.key !== l.key)); setRes(null); }} className="fx-icon grid h-8 w-8 place-items-center rounded-full text-faint hover:bg-well hover:text-ink"><Icon name="close" size={17} /></button>}
                  </div>
                  {l.drug && (
                    <div className="mt-2.5 grid grid-cols-2 gap-2 sm:grid-cols-4">
                      <label className="flex h-10 items-center rounded-[10px] border border-line bg-surface px-2.5 focus-within:border-primary">
                        <input inputMode="decimal" value={l.dose} onChange={(e) => set(l.key, { dose: e.target.value.replace(/[^\d.]/g, "") })} placeholder="Dose" className="min-w-0 flex-1 bg-transparent font-semibold outline-none tnum" />
                        <span className="text-caption text-muted">{d?.unit}</span>
                      </label>
                      <select value={l.route} onChange={(e) => set(l.key, { route: e.target.value })} className={inputCls}>
                        {["PO", "IV", "IM", "SC", "INH", "PR", "TOP"].map((r) => <option key={r}>{r}</option>)}
                      </select>
                      <select value={l.frequency} onChange={(e) => set(l.key, { frequency: e.target.value })} className={inputCls}>
                        {[...new Set([...(cat?.frequencies ?? []), l.frequency].filter(Boolean))].map((f) => <option key={f}>{f}</option>)}
                      </select>
                      <label className="flex h-10 items-center rounded-[10px] border border-line bg-surface px-2.5 focus-within:border-primary">
                        <input inputMode="numeric" value={l.days} onChange={(e) => set(l.key, { days: e.target.value.replace(/\D/g, "") })} placeholder="Days" className="min-w-0 flex-1 bg-transparent outline-none tnum" />
                        <span className="text-caption text-muted">days</span>
                      </label>
                    </div>
                  )}
                  {c && v && (
                    <div className="mt-2.5 space-y-1.5 animate-rise">
                      <div className="flex flex-wrap items-center gap-2 text-body">
                        <span className={cx("inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-caption font-semibold", TONE[v.tone])}><Icon name={v.icon} size={14} />{v.label}</span>
                        {c.heal?.dose != null && <span className="text-muted">HEAL: <span className="font-semibold text-ink">{c.heal.dose} {c.heal.unit} {c.heal.route} {c.heal.frequency}</span></span>}
                        {c.heal?.dose != null && String(c.heal.dose) !== l.dose && <button onClick={() => set(l.key, { dose: String(c.heal!.dose), route: c.heal!.route, frequency: c.heal!.frequency })} className="font-semibold text-primary hover:underline">Use HEAL’s</button>}
                      </div>
                      {c.flags.map((f) => <p key={f} className="text-body text-ink-2">· {f}</p>)}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
          <Button icon="add" onClick={() => { setLines([...lines, blank()]); setRes(null); }}>Add a medicine</Button>
          {res && (res.across.length > 0 || res.usual_not_prescribed.length > 0) && (
            <div className="space-y-2 rounded-card bg-surface p-3.5 shadow-card animate-rise">
              {res.across.map((a) => <p key={a} className="flex items-start gap-1.5 text-body text-t2"><Icon name="warning" size={16} className="mt-px" />{a}</p>)}
              {res.usual_not_prescribed.length > 0 && (
                <div className="text-body">
                  <p className="text-muted">Often used for {diagnosis.toLowerCase()} and not on your list:</p>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">{res.usual_not_prescribed.map((u) => (
                    <button key={u} onClick={() => { const dd = drugs?.find((y) => y.name === u); setLines([...lines.filter((x) => x.drug), { ...blank(), drug: u, route: dd?.route ?? "", frequency: dd?.frequency ?? "" }]); setRes(null); }}
                      className="fx-soft rounded-full bg-well px-2.5 py-1 text-caption font-medium hover:text-primary">+ {u}</button>))}</div>
                </div>
              )}
            </div>
          )}
          {err && <ErrorNote error={err} />}
          <p className="text-caption text-faint">{res?.advisory ?? "Second opinion only. HEAL checks against the hospital formulary; you decide and sign."}</p>
          <div className="flex gap-2">
            <Button className="flex-1" icon="fact_check" disabled={!ready || busy} onClick={() => run(false)}>{busy && !res ? "Checking…" : res ? "Check again" : "Check with HEAL"}</Button>
            <Button className="flex-1" variant="primary" icon="front_hand" disabled={!res || busy || !!holdReason} onClick={() => run(true)}>Send for my signature</Button>
          </div>
          {/* Why the button is off, in words beside it: never only in a tooltip. */}
          {holdReason && <p className="flex items-start gap-1.5 text-body font-medium text-t2"><Icon name="error" size={15} className="mt-px shrink-0" fill />{holdReason}</p>}
        </div>
      )}
    </Sheet>
  );
}
