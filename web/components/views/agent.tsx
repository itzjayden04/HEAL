"use client";
// Your own agent. Everyone gets one for the work type they signed in with: it holds the tools that work type uses
// every day, says how far each tool may act on its own, and who signs what it suggests.
import { useMemo, useState } from "react";
import { post } from "@/lib/api";
import { ago } from "@/lib/format";
import { approverText, DEPARTMENT_LABEL, roleColor } from "@/lib/roles";
import { useHeal } from "@/lib/store";
import { useApi } from "@/lib/useApi";
import type { AgentTool, MyAgent, Note, ToolParam } from "@/lib/types";
import { NoteSheet } from "../notes";
import { Sheet } from "../overlay";
import { DraftList, JobList, teamJobs } from "../shell/Panel";
import { Button, Card, cx, Empty, ErrorNote, Field, Icon, IconTile, inputCls, PageHeader, Pill, Segmented, Skeleton, Stat, TierBadge } from "../ui";

const KIND: Record<string, { label: string; icon: string; color: string; hint: string }> = {
  T0: { label: "Looks things up", icon: "visibility", color: "var(--c-blue)", hint: "Reads only. Changes nothing." },
  T1: { label: "Does it for you", icon: "bolt", color: "var(--c-green)", hint: "Paperwork. Done at once and logged; documents still need your signature." },
  T2: { label: "Suggests, a person signs", icon: "front_hand", color: "var(--c-orange)", hint: "Clinical. Nothing happens until the named person approves." },
};

function toolIcon(t: AgentTool) {
  const n = t.name;
  if (t.tier === "T2") return "front_hand";
  if (t.tier === "T0") return n.includes("worklist") || n.includes("queue") ? "list_alt" : n.includes("census") ? "groups" : "search";
  if (t.params.some((p) => p.name === "priority")) return "send";
  return "edit_document";
}

export function MyAgentView() {
  const { approvals, tasks, role, manifest } = useHeal();
  const { data, error, reload } = useApi<MyAgent>(`/api/me/agent?t=${approvals.length}-${tasks.length}`);
  const [q, setQ] = useState("");
  const [run, setRun] = useState<{ agent: string; tool: AgentTool } | null>(null);
  const color = roleColor(manifest?.color);

  if (error) return <ErrorNote error={error} />;
  if (!data) return <div className="space-y-3"><Skeleton className="h-24 rounded-card" /><Skeleton className="h-64 rounded-card" /></div>;
  const mine = data.team.filter((a) => a.name !== "liaison");
  const all = mine.flatMap((a) => a.tools.map((t) => ({ agent: a.name, tool: t })));
  const shown = all.filter(({ tool }) => !q || `${tool.display_name} ${tool.description}`.toLowerCase().includes(q.toLowerCase()));
  const uses = all.reduce((n, x) => n + x.tool.uses, 0);
  const waiting = approvals.filter((a) => a.status === "pending" && a.required_role === role).length;

  return (
    <>
      <div className="mb-6 flex flex-wrap items-center gap-4">
        <IconTile icon={manifest?.manifest.icon ?? "smart_toy"} color={color} size={64} />
        <div className="min-w-0 flex-1">
          <p className="text-[12px] font-semibold uppercase tracking-[0.06em] text-muted">{data.work_type_label} · {DEPARTMENT_LABEL[manifest?.department ?? ""]}</p>
          <h1 className="text-[28px] leading-[34px] font-bold tracking-[-0.03em]">{data.name}</h1>
          <p className="mt-1 text-muted">{data.summary} It works only for you, and every step it takes is logged in your name.</p>
        </div>
      </div>
      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Tools" value={all.length} icon="construction" />
        <Stat label="Runs for you" value={uses} icon="history" />
        <Stat label="Waiting for your signature" value={waiting} icon="front_hand" tone={waiting ? "warn" : undefined} />
        <Stat label="Can act alone" value={all.filter((x) => x.tool.tier === "T1").length} icon="bolt" tone="ok" />
      </div>

      <div className="mb-3 flex flex-wrap items-center gap-3">
        <h2 className="text-title font-semibold">What your agent can do</h2>
        <span className="flex-1" />
        <label className="flex h-9 w-64 items-center gap-2 rounded-full bg-well px-3">
          <Icon name="search" size={17} className="text-faint" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a tool" className="min-w-0 flex-1 bg-transparent outline-none" />
        </label>
      </div>

      <div className="grid gap-5 xl:grid-cols-3">
        {(["T1", "T2", "T0"] as const).map((tier) => {
          const list = shown.filter((x) => x.tool.tier === tier);
          if (!list.length) return null;
          const k = KIND[tier];
          return (
            <Card key={tier} bodyClass="p-0" title={<span className="flex items-center gap-2"><IconTile icon={k.icon} color={k.color} size={24} />{k.label}</span>}
              subtitle={k.hint}>
              <ul className="divide-y divide-line">
                {list.map(({ agent, tool }) => (
                  <li key={tool.name}>
                    <button onClick={() => setRun({ agent, tool })} className="flex w-full items-start gap-3 px-4 py-3 text-left hover:bg-ink/[0.03]">
                      <span className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-[9px] bg-well text-ink-2"><Icon name={toolIcon(tool)} size={18} /></span>
                      <span className="min-w-0 flex-1">
                        <span className="block font-medium">{tool.display_name}</span>
                        <span className="block text-[12.5px] text-muted">{tool.description}</span>
                        <span className="mt-1 flex flex-wrap gap-1.5 text-[11px] text-faint">
                          {tool.approver_role && <span>Signed by {approverText(tool.approver_role)}</span>}
                          {tool.uses > 0 && <span>Used {tool.uses}× · last {ago(tool.last_used!)}</span>}
                        </span>
                      </span>
                      <Icon name="chevron_right" size={18} className="mt-1.5 text-faint" />
                    </button>
                  </li>
                ))}
              </ul>
            </Card>
          );
        })}
      </div>

      <div className="mt-6 grid gap-5 lg:grid-cols-2">
        <Card title="Agents on your team" icon="groups" bodyClass="p-0">
          <ul className="divide-y divide-line">
            {data.team.map((a) => (
              <li key={a.name} className="flex items-start gap-3 px-4 py-3">
                <span className={cx("mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-[9px]", a.enabled ? "bg-primary-soft text-primary" : "bg-well text-faint")}>
                  <Icon name={a.name === "liaison" ? "hub" : "smart_toy"} size={18} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">{a.display_name} {!a.enabled && <Pill tone="critical">Switched off</Pill>}</span>
                  <span className="block text-[12.5px] text-muted">{a.description}</span>
                </span>
                <TierBadge tier={a.max_tier} short />
              </li>
            ))}
          </ul>
        </Card>
        <Card title="Recent work for you" icon="history" bodyClass="p-0">
          {!data.recent.length && <Empty icon="history" title="Nothing yet">Run a tool and it shows here.</Empty>}
          <ul className="divide-y divide-line">
            {data.recent.map((r) => {
              const t = all.find((x) => x.tool.name === r.tool)?.tool;
              return (
                <li key={r.id} className="flex items-center gap-3 px-4 py-2.5">
                  <Icon name="check_circle" size={17} className="text-ok" fill />
                  <span className="min-w-0 flex-1 truncate">{t?.display_name ?? r.tool}</span>
                  <TierBadge tier={r.tier} short />
                  <span className="text-[12px] text-faint">{ago(r.ts)}</span>
                </li>
              );
            })}
          </ul>
        </Card>
      </div>
      <RunSheet key={run?.tool.name ?? "none"} target={run} onClose={() => setRun(null)} onDone={reload} />
    </>
  );
}

// ---------------------------------------------------------------- run a tool
const LABEL: Record<string, string> = {
  encounter_id: "Patient", patient_id: "Patient", details: "What you need", drug_name: "Drug", imaging_approval_id: "Scan",
  observations: "Your observations", bed_id: "Bed", ward: "Ward", priority: "Priority", department: "Team", dictation: "Your dictation",
  hours: "Open longer than (hours)", study: "Study", reason: "Reason", chief_complaint: "Complaint", full_name: "Full name", age: "Age",
  title: "Title", to_department: "To team", to_role: "To work type", after_task_id: "After job", sex: "Sex", weight_kg: "Weight (kg)",
  allergies: "Allergies (comma separated)",
};

function ParamInput({ p, value, onChange }: { p: ToolParam; value: string; onChange: (v: string) => void }) {
  const { encounters, patients, patient, bed, beds, approvals } = useHeal();
  const wards = useMemo(() => [...new Set(beds.map((b) => b.ward))], [beds]);
  if (p.name === "encounter_id") {
    return (
      <select value={value} onChange={(e) => onChange(e.target.value)} className={inputCls}>
        <option value="">Choose a patient in hospital…</option>
        {encounters.filter((e) => e.status !== "discharged").map((e) => {
          const pt = patient(e.patient_id); const b = bed(e.bed_id);
          return <option key={e.id} value={e.id}>{pt?.full_name} · {b ? `${b.ward} ${b.label}` : DEPARTMENT_LABEL[e.department]} · {e.chief_complaint}</option>;
        })}
      </select>
    );
  }
  if (p.name === "patient_id") {
    return (
      <select value={value} onChange={(e) => onChange(e.target.value)} className={inputCls}>
        <option value="">Choose a patient…</option>
        {patients.map((x) => <option key={x.id} value={x.id}>{x.full_name} · {x.mrn}</option>)}
      </select>
    );
  }
  if (p.name === "imaging_approval_id") {
    return (
      <select value={value} onChange={(e) => onChange(e.target.value)} className={inputCls}>
        <option value="">Choose a signed scan order…</option>
        {approvals.filter((a) => a.action === "imaging_order" && a.status === "approved" && !a.payload.report).map((a) => (
          <option key={a.id} value={a.id}>{a.payload.study} · {patient(a.patient_id)?.full_name}</option>
        ))}
      </select>
    );
  }
  if (p.name === "bed_id") {
    return (
      <select value={value} onChange={(e) => onChange(e.target.value)} className={inputCls}>
        <option value="">Choose a bed waiting for cleaning…</option>
        {beds.filter((b) => b.status === "cleaning").map((b) => <option key={b.id} value={b.id}>{b.label} · {b.ward}</option>)}
      </select>
    );
  }
  if (p.name === "ward") {
    return (
      <select value={value} onChange={(e) => onChange(e.target.value)} className={inputCls}>
        <option value="">Any ward</option>
        {wards.map((w) => <option key={w}>{w}</option>)}
      </select>
    );
  }
  if (p.name === "department" || p.name === "to_department") {
    return (
      <select value={value} onChange={(e) => onChange(e.target.value)} className={inputCls}>
        <option value="">{p.required ? "Choose a team…" : "My team"}</option>
        {Object.keys(DEPARTMENT_LABEL).filter((k) => !["shared", "liaison", "admin"].includes(k)).map((k) => <option key={k} value={k}>{DEPARTMENT_LABEL[k]}</option>)}
      </select>
    );
  }
  if (p.name === "priority") {
    return <Segmented value={(value || "routine") as "routine"} onChange={onChange}
      options={[{ id: "routine", label: "Routine" }, { id: "urgent", label: "Urgent" }, { id: "stat", label: "Now (stat)" }]} />;
  }
  if (["details", "observations", "dictation", "reason"].includes(p.name)) {
    return <textarea rows={4} value={value} onChange={(e) => onChange(e.target.value)} className={cx(inputCls, "h-auto py-2")}
      placeholder={p.name === "details" ? "In your own words. The agent uses only this and the record." : ""} />;
  }
  return <input value={value} onChange={(e) => onChange(e.target.value)} className={inputCls}
    inputMode={p.type === "int" || p.type === "float" ? "decimal" : undefined} />;
}

function coerce(p: ToolParam, v: string): unknown {
  if (v === "") return undefined;
  if (p.type === "int") return parseInt(v, 10);
  if (p.type === "float") return parseFloat(v);
  if (p.type.startsWith("list")) return v.split(",").map((s) => s.trim()).filter(Boolean);
  return v;
}

function RunSheet({ target, onClose, onDone }: { target: { agent: string; tool: AgentTool } | null; onClose: () => void; onDone: () => void }) {
  const { reload, go } = useHeal();
  const [vals, setVals] = useState<Record<string, string>>({});
  const [result, setResult] = useState<unknown>(null);
  const [note, setNote] = useState<Note | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!target) return null;
  const { tool } = target;
  const k = KIND[tool.tier];
  const missing = tool.params.some((p) => p.required && !vals[p.name]);

  async function run() {
    setBusy(true); setErr(null); setResult(null);
    try {
      const args = Object.fromEntries(tool.params.map((p) => [p.name, coerce(p, vals[p.name] ?? "")]).filter(([, v]) => v !== undefined));
      const r = await post<{ result: unknown }>(`/api/agents/${target!.agent}/tools/${tool.name}`, { args });
      setResult(r.result); onDone(); reload();
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }

  const res = result as Record<string, unknown> | unknown[] | null;
  // Signing replaces the tool sheet, so there is only ever one sheet on screen.
  if (note) return <NoteSheet key={note.id} note={note} onClose={() => { setNote(null); onClose(); }} />;
  return (
    <Sheet open onClose={onClose} width={560} title={tool.display_name} subtitle={tool.description}>
      <div className="space-y-4">
        <div className="flex items-start gap-3 rounded-card bg-surface p-3 shadow-card">
          <IconTile icon={k.icon} color={k.color} size={30} />
          <div className="min-w-0 text-[13px]">
            <p className="font-semibold">{k.label}</p>
            <p className="text-muted">{k.hint}{tool.approver_role ? ` Signed by ${approverText(tool.approver_role)}.` : ""}</p>
          </div>
        </div>
        {tool.params.length > 0 && (
          <div className="space-y-3 rounded-card bg-surface p-4 shadow-card">
            {tool.params.map((p) => (
              <Field key={p.name} label={LABEL[p.name] ?? p.name.replace(/_/g, " ")} hint={p.required ? undefined : "Optional"}>
                <ParamInput p={p} value={vals[p.name] ?? ""} onChange={(v) => setVals({ ...vals, [p.name]: v })} />
              </Field>
            ))}
          </div>
        )}
        {err && <ErrorNote error={err} />}
        <Button variant="primary" icon={tool.tier === "T2" ? "front_hand" : tool.tier === "T0" ? "search" : "bolt"} className="w-full" disabled={busy || missing} onClick={run}>
          {busy ? "Working…" : tool.tier === "T2" ? "Draft for sign-off" : tool.tier === "T0" ? "Look it up" : "Do it"}
        </Button>
        {res != null && <Result value={res} onOpenNote={(id, body, title) => setNote({
          id, body, title, encounter_id: null, kind: "", drafted_by_agent: target.agent, requested_by: null, status: "draft",
          signed_by: null, signed_at: null, created_at: new Date().toISOString(),
        })} onApprovals={() => { onClose(); go("approvals"); }} />}
      </div>
    </Sheet>
  );
}

function Result({ value, onOpenNote, onApprovals }: {
  value: Record<string, unknown> | unknown[]; onOpenNote: (id: number, body: string, title: string) => void; onApprovals: () => void;
}) {
  if (Array.isArray(value)) {
    if (!value.length) return <Empty icon="check_circle" title="Nothing found">All clear right now.</Empty>;
    return (
      <Card bodyClass="p-0" title={`${value.length} found`}>
        <ul className="divide-y divide-line">
          {value.slice(0, 50).map((row, i) => <li key={i} className="px-4 py-2.5"><KV obj={row as Record<string, unknown>} /></li>)}
        </ul>
      </Card>
    );
  }
  const v = value as Record<string, unknown>;
  if (typeof v.note_id === "number") {
    return (
      <div className="space-y-3 rounded-card bg-surface p-4 shadow-card">
        <p className="flex items-center gap-1.5 font-semibold text-ok"><Icon name="check_circle" size={18} fill /> Drafted. It needs your signature.</p>
        <pre className="max-h-64 overflow-auto whitespace-pre-wrap rounded-lg bg-well p-3 text-[12.5px] leading-5">{String(v.body)}</pre>
        <Button variant="primary" icon="draw" className="w-full" onClick={() => onOpenNote(v.note_id as number, String(v.body), String(v.title))}>Read, edit and sign</Button>
      </div>
    );
  }
  if (typeof v.approval_id === "number") {
    return (
      <div className="space-y-3 rounded-card border border-t2-line bg-t2-bg/60 p-4">
        <p className="flex items-center gap-1.5 font-semibold text-t2"><Icon name="front_hand" size={18} fill /> Suggestion drafted. Nothing happens until it is signed.</p>
        <p className="text-ink-2">Waiting for {String(v.waiting_for ?? "sign-off")}.</p>
        <Button icon="task_alt" onClick={onApprovals}>Open approvals</Button>
      </div>
    );
  }
  if (typeof v.task_id === "number") {
    return (
      <p className="flex items-center gap-1.5 rounded-card bg-ok-bg p-4 font-semibold text-ok">
        <Icon name="send" size={18} /> Sent to {String(v.sent_to ?? "the team")} ({String(v.priority ?? v.status ?? "routine")}). It is in their job list now.
      </p>
    );
  }
  return <div className="rounded-card bg-surface p-4 shadow-card"><KV obj={v} /></div>;
}

function KV({ obj }: { obj: Record<string, unknown> }) {
  const show = (x: unknown): string => Array.isArray(x) ? x.map(show).join(", ") : x && typeof x === "object"
    ? Object.entries(x).map(([k, v]) => `${k.replace(/_/g, " ")} ${show(v)}`).join(" · ") : String(x ?? "–");
  return (
    <dl className="grid grid-cols-[minmax(90px,auto)_1fr] gap-x-3 gap-y-0.5 text-[13px]">
      {Object.entries(obj).filter(([k]) => !k.endsWith("_id") || k === "encounter_id").map(([k, val]) => (
        <div key={k} className="contents"><dt className="text-muted">{k.replace(/_/g, " ")}</dt><dd className="min-w-0 break-words">{show(val)}</dd></div>
      ))}
    </dl>
  );
}

// ---------------------------------------------------------------- team home, for work types without a bespoke screen
export function TeamHome() {
  const { manifest, tasks, role, approvals, user, go } = useHeal();
  const jobs = teamJobs(tasks, manifest?.department, role);
  const waiting = approvals.filter((a) => a.status === "pending" && a.required_role === role);
  const urgent = jobs.filter((j) => j.payload?.priority && j.payload.priority !== "routine").length;
  const first = user.display_name.replace(/^Dr\.?\s*/, "").split(" ")[0];
  return (
    <>
      <PageHeader eyebrow={`${manifest?.manifest.department_label ?? ""} · ${manifest?.display_name ?? ""}`} title={`Hello, ${first}`}
        subtitle={manifest?.manifest.summary}
        actions={<Button variant="primary" icon="smart_toy" onClick={() => go("agent")}>Open my agent</Button>} />
      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Open team jobs" value={jobs.length} icon="inbox" />
        <Stat label="Urgent" value={urgent} icon="priority_high" tone={urgent ? "critical" : undefined} />
        <Stat label="Waiting for your signature" value={waiting.length} icon="front_hand" tone={waiting.length ? "warn" : undefined} />
        <Stat label="Your agent's tools" value={manifest?.manifest.tools.length ?? 0} icon="construction" />
      </div>
      <div className="grid gap-5 lg:grid-cols-[3fr_2fr]">
        <Card title="Team jobs" icon="inbox" bodyClass="p-0" action={<Button size="sm" variant="ghost" onClick={() => go("tasks")}>All</Button>}>
          <JobList jobs={jobs} />
        </Card>
        <Card title="To sign" icon="draw" bodyClass="p-0"><DraftList /></Card>
      </div>
    </>
  );
}
