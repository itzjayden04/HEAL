"use client";
// The role assistant: a teammate who knows your job. Every work type has the same anatomy: a mission line, then what the
// assistant does for you, grouped by how it helps (keeps watch, writes it, helps you decide, hands off). Clinical help is
// suggest-only: anything marked "You sign" waits for a named person before it counts.
import { useEffect, useMemo, useState } from "react";
import { post } from "@/lib/api";
import { approverText, roleColor } from "@/lib/roles";
import { useHeal } from "@/lib/store";
import { useApi, useLatest } from "@/lib/useApi";
import type { AgentTool, AssistantFeature, CalcResult, FormField, MyAgent, Note } from "@/lib/types";
import { Mascot } from "../buddy";
import { NoteSheet } from "../notes";
import { encounterOptions, Picker } from "../picker";
import { Sheet } from "../overlay";
import { Button, cx, Empty, ErrorNote, Field, Icon, IconTile, Info, inputCls, Segmented, Skeleton } from "../ui";
import { RunSheet } from "./agent";
import { ImageReadSheet } from "./imageread";
import { DiagnosisSheet, PrescriptionSheet } from "./doctor";
import { StepSheet } from "./steps";

type Section = "all" | "watch" | "write" | "decide" | "handoff";

const SECTIONS: { id: Exclude<Section, "all">; label: string; hint: string; icon: string; color: string }[] = [
  { id: "watch", label: "Keeps watch", hint: "Live lists and boards. Reads only, changes nothing.", icon: "visibility", color: "var(--c-blue)" },
  { id: "write", label: "Writes it for you", hint: "Drafts the paperwork. You read and sign.", icon: "edit_document", color: "var(--c-green)" },
  { id: "decide", label: "Helps you decide", hint: "Scores, checks and suggestions. Clinical ones wait for a signature.", icon: "neurology", color: "var(--c-orange)" },
  { id: "handoff", label: "Hands off", hint: "Sends a job to another team's list.", icon: "send", color: "var(--c-indigo, var(--c-primary))" },
];

const TONE_CLS: Record<string, string> = {
  ok: "border-ok-line bg-ok-bg text-ok", info: "border-t1-line bg-t1-bg text-t1",
  warn: "border-t2-line bg-t2-bg text-t2", critical: "border-critical-line bg-critical-bg text-critical",
};

/** What a feature may do on its own, in plain words. */
function chip(tool: AgentTool | undefined, f: AssistantFeature): { label: string; cls: string } {
  if (f.unavailable) return { label: "Not available yet", cls: "bg-well text-faint" };
  if (f.special === "diagnosis") return { label: "Advice only", cls: "bg-t1-bg text-t1" };
  if (f.special === "prescription") return { label: "You sign", cls: "bg-t2-bg text-t2" };
  if (f.image_ai) return { label: "Radiologist signs", cls: "bg-t2-bg text-t2" };
  if (f.view) return { label: "Opens a page", cls: "bg-well text-muted" };
  if (!tool) return { label: "", cls: "" };
  if (tool.tier === "T2") return { label: tool.approver_role ? `Signed by ${approverText(tool.approver_role)}` : "Needs a signature", cls: "bg-t2-bg text-t2" };
  if (tool.tier === "T1") return { label: f.section === "handoff" ? "Sends now" : "Drafts, you sign", cls: "bg-ok-bg text-ok" };
  return f.section === "decide" ? { label: "Advice only", cls: "bg-t1-bg text-t1" } : { label: "Reads only", cls: "bg-t1-bg text-t1" };
}

export function RoleAssistant() {
  const { manifest, param, go, agentLook, approvals, tasks, role, user } = useHeal();
  const isAdmin = user.role === "admin" && role === "admin";
  const { data, error, reload } = useApi<MyAgent>(isAdmin ? null : `/api/me/agent?t=${approvals.length}-${tasks.length}`);
  const [section, setSection] = useState<Section>("all");
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<AssistantFeature | null>(null);
  const [opened, setOpened] = useState<string | null>(null);
  const [rxStart, setRxStart] = useState<{ encounter: string; diagnosis: string } | undefined>();
  const a = manifest?.manifest.assistant;

  const tools = useMemo(() => {
    const m = new Map<string, { agent: string; tool: AgentTool }>();
    data?.team.forEach((ag) => ag.tools.forEach((t) => { if (!m.has(t.name)) m.set(t.name, { agent: ag.name, tool: t }); }));
    return m;
  }, [data]);

  // #agent/<tool> opens that feature straight away (quick actions and the / help sheet link here).
  useEffect(() => {
    if (!a || !param || opened === param || (!data && !isAdmin)) return;
    const f = a.features.find((x) => x.tool === param);
    if (f) { setOpen(f); setOpened(param); }
  }, [a, param, opened, data, isAdmin]);

  if (!a) return <Empty icon="smart_toy" title="No assistant for this work type yet" />;
  // Only when there is nothing to show. A background refresh that failed used to replace the page, which
  // closed an open calculator and lost whatever had been typed into it.
  if (error && !data && !isAdmin) return <ErrorNote error={error} />;
  if (!data && !isAdmin) return (
    <div role="status" aria-busy className="skeleton-in"><span className="sr-only">Loading</span>
      <div className="mb-6 flex items-center gap-4"><Skeleton className="h-16 w-16 rounded-full" /><div className="space-y-2.5"><Skeleton className="h-3 w-32" /><Skeleton className="h-7 w-44" /></div></div>
      <Skeleton className="mb-6 h-9 w-72 rounded-[9px]" />
      <div className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-3">{Array.from({ length: 9 }, (_, i) => (
        <div key={i} className="space-y-2.5 rounded-card bg-surface p-3.5 shadow-card"><Skeleton className="h-3.5 w-[60%]" /><Skeleton className="h-4 w-24 rounded-full" /></div>
      ))}</div>
    </div>
  );

  const shown = a.features.filter((f) => (section === "all" || f.section === section)
    && (!q || `${f.title} ${f.blurb}`.toLowerCase().includes(q.toLowerCase())));
  const counts = Object.fromEntries(SECTIONS.map((s) => [s.id, a.features.filter((f) => f.section === s.id).length]));
  const waiting = approvals.filter((x) => x.status === "pending" && x.required_role === role).length;

  function choose(f: AssistantFeature) {
    if (f.view) { go(f.view); return; }
    setOpen(f);
  }

  return (
    <>
      <header className="mb-6 flex flex-wrap items-center gap-4 animate-rise">
        <Mascot size={64} ring />
        <div className="min-w-0 flex-1">
          <p className="text-caption font-semibold uppercase tracking-[0.06em]" style={{ color: roleColor(manifest?.color) }}>
            Olive · {manifest?.display_name}
          </p>
          <h1 className="flex items-center gap-2 text-display font-bold tracking-[-0.03em]">My agent
            <Info label="What my agent does" below className="mt-1"
              text={`${a.mission}. ${isAdmin ? "Everything you govern, one tap away." : `${agentLook.name} works only for you. Every step is logged in your name.`}`} /></h1>
          {waiting > 0 && <button onClick={() => go("approvals")} className="mt-1 font-medium text-t2 hover:underline">{waiting} waiting for your signature</button>}
        </div>
      </header>

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <Segmented<Section> value={section} onChange={setSection}
          options={[{ id: "all", label: "All", count: a.features.length }, ...SECTIONS.filter((s) => counts[s.id]).map((s) => ({ id: s.id, label: s.label, count: counts[s.id] }))]} />
        <span className="flex-1" />
        <label className="focus-ring flex h-9 w-56 items-center gap-2 rounded-full bg-well px-3">
          <Icon name="search" size={17} className="text-faint" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find" className="min-w-0 flex-1 bg-transparent outline-none" />
        </label>
      </div>

      {!shown.length && <Empty icon="search_off" title="Nothing matches">Try another word.</Empty>}
      <div className="space-y-6">
        {SECTIONS.map((s) => {
          const list = shown.filter((f) => f.section === s.id);
          if (!list.length) return null;
          return (
            <section key={s.id}>
              <h2 className="mb-2 flex items-center gap-2 text-body font-semibold text-ink-2">
                <IconTile icon={s.icon} color={s.color} size={22} />{s.label}
                <Info text={s.hint} label={`About ${s.label}`} />
              </h2>
              <div className="stagger grid gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
                {list.map((f) => {
                  const t = f.tool ? tools.get(f.tool)?.tool : undefined;
                  const c = chip(t, f);
                  const off = f.unavailable || (!f.view && !!f.tool && !tools.has(f.tool));
                  // Compact: the name and what it may do. Everything else sits behind (i), on hover or tap.
                  return (
                    <div key={f.id} className={cx("lift relative flex min-h-[64px] items-center gap-3 rounded-card bg-surface p-3 pr-2 shadow-card hover:z-10 focus-within:z-10", off && "opacity-50")}>
                      <button onClick={() => choose(f)} disabled={off} aria-label={f.title}
                        className="absolute inset-0 rounded-card focus-visible:outline-2 focus-visible:outline-primary disabled:cursor-not-allowed" />
                      <span className="pointer-events-none min-w-0 flex-1">
                        <span className="flex items-center gap-1.5 font-semibold leading-5">
                          <span className="truncate">{f.title}</span>
                          {f.frontier && <Icon name="explore" size={14} className="shrink-0 text-faint" />}
                        </span>
                        <span className="mt-1 flex flex-wrap items-center gap-1.5">
                          {c.label && <span className={cx("rounded-full px-2 py-0.5 text-caption font-medium", c.cls)}>{c.label}</span>}
                          {f.steps && <span className="text-caption text-faint">{f.steps.length - 1} steps</span>}
                          {f.form && <span className="text-caption text-faint">{f.form.length} questions</span>}
                        </span>
                      </span>
                      <Info label={`About ${f.title}`} align="end" className="relative z-[1]">
                        <span className="block font-semibold">{f.title}</span>
                        <span className="mt-0.5 block text-white/80">{f.blurb}</span>
                        {f.unavailable && <span className="mt-1.5 block text-white/70">Not available yet.</span>}
                        {off && !f.unavailable && <span className="mt-1.5 block text-white/70">Switched off by an administrator.</span>}
                        {f.steps && <span className="mt-1.5 block text-white/70">Steps: {f.steps.filter((x) => x.name !== "_notes").map((x) => x.label).join(" → ")}</span>}
                        {f.basis && <span className="mt-1.5 block text-white/70">Based on {f.basis}</span>}
                        {c.label && <span className="mt-1.5 block text-white/70">{c.label}{t?.tier === "T2" ? ". Nothing happens until it is signed." : t?.tier === "T1" ? ". Logged in your name." : "."}</span>}
                      </Info>
                      <Icon name={f.view ? "arrow_forward" : "chevron_right"} size={17} className="pointer-events-none shrink-0 text-faint" />
                    </div>
                  );
                })}
              </div>
            </section>
          );
        })}
      </div>

      {open && open.image_ai && open.tool && tools.get(open.tool) && (
        <ImageReadSheet key={open.id} title={open.title} blurb={open.blurb} kinds={open.image_ai} agent={tools.get(open.tool)!.agent} onClose={() => setOpen(null)} />
      )}
      {open && open.form && tools.get(open.tool!) && (
        <CalcSheet key={open.id} feature={open} agent={tools.get(open.tool!)!.agent} tool={tools.get(open.tool!)!.tool} onClose={() => setOpen(null)} onDone={reload} />
      )}
      {open?.special === "diagnosis" && tools.get(open.tool!) && (
        <DiagnosisSheet agent={tools.get(open.tool!)!.agent} onClose={() => setOpen(null)}
          onPrescribe={(encounter, diagnosis) => { setRxStart({ encounter, diagnosis }); setOpen(a.features.find((x) => x.special === "prescription") ?? null); }} />
      )}
      {open?.special === "prescription" && tools.get(open.tool!) && (
        <PrescriptionSheet key={rxStart?.encounter ?? "rx"} agent={tools.get(open.tool!)!.agent} start={rxStart} onClose={() => { setOpen(null); setRxStart(undefined); }} />
      )}
      {open && open.steps && open.tool && tools.get(open.tool) && (
        <StepSheet key={open.id} feature={open} agent={tools.get(open.tool)!.agent} tool={tools.get(open.tool)!.tool} onClose={() => setOpen(null)} onDone={reload} />
      )}
      {open && !open.form && !open.steps && !open.special && !open.image_ai && open.tool && tools.get(open.tool) && (
        <RunSheet key={open.id} target={tools.get(open.tool)!} onClose={() => setOpen(null)} onDone={reload} />
      )}
    </>
  );
}

// ---------------------------------------------------------------- calculators
function FormInput({ f, value, onChange, placeholder }: { f: FormField; value: unknown; onChange: (v: unknown) => void; placeholder?: string }) {
  const h = useHeal();
  if (f.type === "encounter") {
    return <Picker value={String(value ?? "")} onChange={onChange} options={encounterOptions(h)} placeholder="Choose a patient in hospital…"
      searchPlaceholder="Name, MRN, bed or complaint" empty="No patients in hospital right now." />;
  }
  if (f.type === "bool") {
    return (
      <button role="switch" aria-checked={!!value} onClick={() => onChange(!value)}
        className={cx("fx-toggle flex w-full items-center gap-3 rounded-[10px] border px-3 py-2 text-left", value ? "border-primary bg-primary-soft" : "border-line bg-surface")}>
        <span className={cx("grid h-5 w-5 shrink-0 place-items-center rounded-[6px] border-2", value ? "border-primary bg-primary text-on-primary" : "border-line-strong")}>
          {!!value && <Icon name="check" size={14} />}
        </span>
        <span className="flex-1">{f.label}</span>
      </button>
    );
  }
  if (f.type === "choice") {
    if (f.options.length <= 3 && f.options.every((o) => o.label.length <= 14)) {
      return <Segmented value={String(value ?? "")} onChange={onChange} options={f.options.map((o) => ({ id: o.value, label: o.label }))} />;
    }
    return (
      <select value={String(value ?? "")} onChange={(e) => onChange(e.target.value)} className={inputCls}>
        <option value="">Choose…</option>
        {f.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    );
  }
  const numeric = f.type === "int" || f.type === "float";
  return (
    <div className="relative">
      <input value={String(value ?? "")} onChange={(e) => onChange(e.target.value)} inputMode={numeric ? "decimal" : undefined} placeholder={placeholder}
        className={cx(inputCls, f.unit && "pr-16", placeholder && "placeholder:text-primary/70")} />
      {f.unit && <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-caption text-faint">{f.unit}</span>}
    </div>
  );
}

function CalcSheet({ feature, agent, tool, onClose, onDone }: {
  feature: AssistantFeature; agent: string; tool: AgentTool; onClose: () => void; onDone: () => void;
}) {
  const h = useHeal();
  const { reload, go } = h;
  const [vals, setVals] = useState<Record<string, unknown>>({});
  const [auto, setAuto] = useState<string[]>([]); // filled from the patient's record, shown as such
  const [result, setResult] = useState<CalcResult | null>(null);
  const [note, setNote] = useState<Note | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const latest = useLatest();
  const form = feature.form ?? [];
  /** Any change makes the score on screen answer a question nobody asked. Clear it, and drop the run in flight. */
  const invalidate = () => { setResult(null); setNote(null); setErr(null); latest.cancel(); };
  const missing = form.some((f) => f.required && f.type !== "bool" && (vals[f.name] === undefined || vals[f.name] === ""));
  const bools = form.filter((f) => f.type === "bool");
  const rest = form.filter((f) => f.type !== "bool");
  const enc = h.encounters.find((e) => String(e.id) === String(vals.encounter_id ?? ""));
  /** The chart's value for a vitals question, which the server uses when the box is left blank. */
  const chart = (f: FormField): string | undefined => {
    const v = f.record && enc?.vitals ? (enc.vitals as Record<string, number | undefined>)[f.record] : undefined;
    if (v == null) return undefined;
    if (f.name === "consciousness") return v >= 15 ? "A" : "CVPU";
    return String(v);
  };
  const asked = rest.filter((f) => f.type !== "encounter");
  const answered = asked.filter((f) => (vals[f.name] !== undefined && vals[f.name] !== "") || chart(f) !== undefined).length;

  /**
   * Picking a patient starts the form again from that patient alone. Keeping the old answers meant A's
   * weight, sex and ticked history were sent under B whenever B's record had no value of its own, and A's
   * score stayed on screen above B's name.
   */
  function pickPatient(v: unknown) {
    const e = h.encounters.find((x) => String(x.id) === String(v ?? ""));
    const p = e ? h.patient(e.patient_id) : undefined;
    const next: Record<string, unknown> = { encounter_id: v };
    const got: string[] = [];
    if (p) {
      const born = p.date_of_birth ? new Date(p.date_of_birth) : null;
      const months = born ? Math.max(0, Math.floor((Date.now() - born.getTime()) / (30.4375 * 86400000))) : null;
      const fill: Record<string, string | undefined> = {
        weight_kg: p.weight_kg != null ? String(p.weight_kg) : undefined,
        age: months != null ? String(Math.floor(months / 12)) : undefined,
        age_months: months != null ? String(months) : undefined,
        sex: p.sex === "M" || p.sex === "F" ? p.sex : undefined,
      };
      for (const f of form) {
        const x = fill[f.name];
        if (x === undefined) continue;
        if (f.type === "choice" && !f.options.some((o) => o.value === x)) continue;
        next[f.name] = x; got.push(f.name);
      }
    }
    invalidate();
    setVals(next); setAuto(got);
  }

  async function run() {
    const mine = latest.start();
    setBusy(true); setErr(null); setResult(null);
    try {
      const args: Record<string, unknown> = {};
      for (const f of form) {
        const v = vals[f.name];
        if (v === undefined || v === "") continue;
        if (f.type === "int" || f.type === "encounter") args[f.name] = parseInt(String(v), 10);
        else if (f.type === "float") args[f.name] = parseFloat(String(v));
        else args[f.name] = v;
      }
      const r = await post<{ result: CalcResult }>(`/api/agents/${agent}/tools/${tool.name}`, { args });
      if (!mine()) return; // the form changed while this ran: the score is about the old answers
      setResult(r.result); onDone(); reload();
    } catch (e) { if (mine()) setErr((e as Error).message); } finally { if (mine()) setBusy(false); }
  }

  if (note) return <NoteSheet key={note.id} note={note} onClose={() => { setNote(null); onClose(); }} />;
  const signer = tool.tier === "T2" ? approverText(tool.approver_role ?? "") : null;
  return (
    <Sheet open onClose={onClose} width={560} title={feature.title} help={feature.blurb}>
      <div className="space-y-4">
        <div className="space-y-3 rounded-card bg-surface p-4 shadow-card">
          {asked.length > 1 && (
            <div className="flex items-center gap-2">
              <div className="h-1 flex-1 overflow-hidden rounded-full bg-well"><div className="h-full rounded-full bg-primary transition-[width] duration-300" style={{ width: `${(answered / asked.length) * 100}%` }} /></div>
              <span className="text-caption text-muted tnum">{answered} of {asked.length}</span>
            </div>
          )}
          {rest.map((f) => {
            const c = chart(f);
            const hint = f.type === "encounter" ? (enc ? "Fills weight, age, sex and charted vitals" : f.help ?? undefined)
              : auto.includes(f.name) && vals[f.name] !== undefined ? "From the record"
              : c !== undefined && (vals[f.name] === undefined || vals[f.name] === "") ? `Chart says ${c}${f.unit ? ` ${f.unit}` : ""}. `
              : f.help ?? (f.required ? undefined : "Optional");
            return (
              <Field key={f.name} label={f.label} hint={hint}>
                <FormInput f={f} value={vals[f.name]} placeholder={c && f.type !== "choice" ? c : undefined}
                  onChange={(v) => { if (f.type === "encounter") pickPatient(v); else { invalidate(); setVals({ ...vals, [f.name]: v }); setAuto((a) => a.filter((x) => x !== f.name)); } }} />
              </Field>
            );
          })}
          {bools.length > 0 && (
            <div className="grid gap-1.5 pt-1">
              <p className="text-caption font-medium text-muted">Tick any that apply{bools.some((b) => vals[b.name]) ? ` · ${bools.filter((b) => vals[b.name]).length} ticked` : ""}</p>
              {bools.map((f) => <FormInput key={f.name} f={f} value={vals[f.name]} onChange={(v) => { invalidate(); setVals({ ...vals, [f.name]: v }); }} />)}
            </div>
          )}
        </div>
        {err && <ErrorNote error={err} />}
        <Button variant="primary" icon={tool.tier === "T2" ? "front_hand" : "calculate"} className="w-full" disabled={busy || missing} onClick={run}>
          {busy ? "Working…" : signer ? `Work it out and send to ${signer}` : tool.tier === "T1" ? "Work it out and file a draft" : "Work it out"}
        </Button>
        {result && (
          <div className="space-y-3 animate-rise">
            <div className={cx("rounded-card border p-4", TONE_CLS[result.tone] ?? TONE_CLS.info)}>
              <div className="flex items-baseline gap-3">
                {result.score !== null && result.score !== undefined && <span className="text-display-lg leading-none font-bold tnum">{result.score}</span>}
                <span className="text-heading font-semibold">{result.band}</span>
              </div>
              <p className="mt-1 text-ink-2">{result.summary}</p>
            </div>
            {result.flags.length > 0 && (
              <ul className="space-y-1">
                {result.flags.map((x) => <li key={x} className="flex items-start gap-2 text-critical"><Icon name="error" size={16} className="mt-0.5" fill />{x}</li>)}
              </ul>
            )}
            {result.breakdown.length > 0 && (
              <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 rounded-card bg-surface p-4 text-body shadow-card">
                {result.breakdown.map(([k, v]) => <div key={k} className="contents"><dt className="text-muted">{k}</dt><dd className="text-right font-medium tnum">{String(v)}</dd></div>)}
              </dl>
            )}
            {result.actions.length > 0 && (
              <div className="rounded-card bg-surface p-4 shadow-card">
                <p className="mb-1.5 text-caption font-semibold uppercase tracking-[0.05em] text-muted">Next steps</p>
                <ul className="space-y-1">{result.actions.map((x) => <li key={x} className="flex gap-2"><Icon name="arrow_right" size={18} className="text-faint" />{x}</li>)}</ul>
              </div>
            )}
            <p className="text-caption text-faint">{result.basis}. {result.advisory}</p>
            {result.approval_id && (
              <div className="flex items-center gap-3 rounded-card border border-t2-line bg-t2-bg/60 p-3">
                <Icon name="front_hand" size={18} className="text-t2" fill />
                <span className="flex-1 text-ink-2">Sent to {result.waiting_for} to sign. It counts only once signed.</span>
                <Button size="sm" onClick={() => { onClose(); go("approvals"); }}>Sign-offs</Button>
              </div>
            )}
            {result.note_id && (
              <Button variant="primary" icon="draw" className="w-full" onClick={() => setNote({
                id: result.note_id!, body: result.body ?? "", title: result.title ?? feature.title, encounter_id: null, kind: "", drafted_by_agent: agent,
                requested_by: null, status: "draft", signed_by: null, signed_at: null, created_at: new Date().toISOString(),
              })}>Read and sign the note</Button>
            )}
          </div>
        )}
      </div>
    </Sheet>
  );
}
