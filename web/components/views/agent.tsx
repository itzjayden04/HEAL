"use client";
// Your own agent. Everyone gets one for the work type they signed in with: it holds the tools that work type uses
// every day, says how far each tool may act on its own, and who signs what it suggests.
import { useEffect, useMemo, useState } from "react";
import { post } from "@/lib/api";
import { ago, greeting } from "@/lib/format";
import { useShift } from "@/lib/shift";
import { approverText, DEPARTMENT_LABEL, ROLE_LABEL, roleColor } from "@/lib/roles";
import { useHeal } from "@/lib/store";
import { useApi } from "@/lib/useApi";
import type { AgentTool, MyAgent, Note, StaffStats, Tool, ToolParam } from "@/lib/types";
import { toast } from "@/lib/toast";
import { BUDDIES, Buddy } from "../buddy";
import { NoteSheet } from "../notes";
import { encounterOptions, patientOptions, Picker, type PickOption } from "../picker";
import { Sheet } from "../overlay";
import { DraftList, JobList, teamJobs } from "../shell/Panel";
import { Button, Card, cx, Empty, ErrorNote, Field, Icon, IconTile, inputCls, PageHeader, Pill, Ring, Segmented, Skeleton, Stat, StatGrid, TierBadge } from "../ui";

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

/** Name your agent and pick its character. Saved on your account, so it follows you to any computer. */
export function Personalise({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { agentLook, setAgentLook } = useHeal();
  const [name, setName] = useState(agentLook.custom ? agentLook.name : "");
  const [avatar, setAvatar] = useState(agentLook.avatar);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { if (open) { setName(agentLook.name === agentLook.defaultName ? "" : agentLook.name); setAvatar(agentLook.avatar); setErr(null); } }, [open, agentLook]);
  async function save(reset = false) {
    setBusy(true); setErr(null);
    try { await setAgentLook(reset ? { agent_name: null, agent_avatar: null } : { agent_name: name.trim() || null, agent_avatar: avatar === "robot" ? null : avatar }); onClose(); }
    catch (e) { setErr((e as Error).message); }
    finally { setBusy(false); }
  }
  return (
    <Sheet open={open} onClose={onClose} title="Make it yours" subtitle="Give your agent a name and a face. Only you see it.">
      <div className="flex flex-col items-center py-4">
        <Buddy key={avatar} kind={avatar} size={104} ring className="morph-in" />
        <p className="mt-3 text-heading font-bold tracking-[-0.02em]">{name.trim() || agentLook.defaultName}</p>
        <p className="text-[12px] text-muted">{name.trim() ? `Your ${agentLook.defaultName.toLowerCase()}` : "Default name"}</p>
      </div>
      <Field label="Name" hint={`${name.length}/40`}>
        <input value={name} maxLength={40} onChange={(e) => setName(e.target.value)} placeholder={agentLook.defaultName} className={inputCls} />
      </Field>
      <p className="mt-5 mb-2 text-[12px] font-medium text-ink-2">Character</p>
      <div role="radiogroup" aria-label="Character" className="stagger grid grid-cols-5 gap-2">
        {BUDDIES.map((b) => (
          <button key={b.id} role="radio" aria-checked={avatar === b.id} onClick={() => setAvatar(b.id)} title={b.label}
            className={cx("fx-toggle flex flex-col items-center gap-1 rounded-2xl border p-2 text-[11px] font-medium",
              avatar === b.id ? "border-primary bg-primary-soft text-primary" : "border-line bg-surface text-muted hover:border-line-strong hover:text-ink")}>
            <Buddy kind={b.id} size={40} still={avatar !== b.id} />
            {b.label}
          </button>
        ))}
      </div>
      {err && <div className="mt-4"><ErrorNote error={err} /></div>}
      <div className="mt-6 flex items-center justify-between gap-2">
        <Button variant="danger" icon="restart_alt" disabled={busy || !agentLook.custom} onClick={() => save(true)}>Use default</Button>
        <div className="flex gap-2">
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="primary" icon="check" disabled={busy} onClick={() => save()}>{busy ? "Saving…" : "Save"}</Button>
        </div>
      </div>
    </Sheet>
  );
}

export function MyAgentView() {
  const { approvals, tasks, role, manifest, param, agentLook } = useHeal();
  const [personalise, setPersonalise] = useState(false);
  const { data, error, reload } = useApi<MyAgent>(`/api/me/agent?t=${approvals.length}-${tasks.length}`);
  const [q, setQ] = useState("");
  const [run, setRun] = useState<{ agent: string; tool: AgentTool } | null>(null);
  const [opened, setOpened] = useState<string | null>(null);
  // #agent/<tool> opens that tool straight away (quick actions and the / help sheet link here).
  useEffect(() => {
    if (!data || !param || opened === param) return;
    const hit = data.team.flatMap((a) => a.tools.map((tool) => ({ agent: a.name, tool }))).find((x) => x.tool.name === param);
    if (hit) { setRun(hit); setOpened(param); }
  }, [data, param, opened]);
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
      <div className="mb-6 flex flex-wrap items-center gap-4 animate-rise">
        <button onClick={() => setPersonalise(true)} title="Change name and character" className="group relative">
          <Buddy kind={agentLook.avatar} size={76} ring />
          <span className="absolute -right-1 -bottom-1 grid h-7 w-7 place-items-center rounded-full bg-surface text-primary shadow-card transition-transform group-hover:scale-110 group-hover:rotate-12">
            <Icon name="edit" size={15} />
          </span>
        </button>
        <div className="min-w-0 flex-1">
          <p className="text-[12px] font-semibold uppercase tracking-[0.06em] text-muted">{data.work_type_label} · {DEPARTMENT_LABEL[manifest?.department ?? ""]}</p>
          <h1 className="text-[28px] leading-[34px] font-bold tracking-[-0.03em]">{agentLook.name}</h1>
          <p className="mt-1 text-muted">{data.summary} It works only for you, and every step it takes is logged in your name.</p>
        </div>
        <Button icon="palette" onClick={() => setPersonalise(true)}>Personalise</Button>
      </div>
      <Personalise open={personalise} onClose={() => setPersonalise(false)} />
      <StatGrid>
        <Stat weight="hero" info="Sign-off" label="Waiting for your signature" value={waiting} icon="front_hand" tone={waiting ? "warn" : "ok"} hint={waiting ? "Drafts your agent wrote for you" : "Nothing to sign"} />
        <Stat label="Runs for you" value={uses} icon="history" />
        <Stat weight="minor" label="Tools" value={all.length} icon="construction" />
        <Stat info="T1" label="Can act alone" value={all.filter((x) => x.tool.tier === "T1").length} icon="bolt" tone="ok" />
      </StatGrid>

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
  const h = useHeal();
  const { patient, beds, approvals } = h;
  const wards = useMemo(() => [...new Set(beds.map((b) => b.ward))], [beds]);
  if (p.name === "encounter_id") {
    return <Picker value={value} onChange={onChange} options={encounterOptions(h)} placeholder="Choose a patient in hospital…"
      searchPlaceholder="Name, MRN, bed or complaint" empty="No patients in hospital right now." />;
  }
  if (p.name === "patient_id") {
    return <Picker value={value} onChange={onChange} options={patientOptions(h)} placeholder="Choose a patient…" searchPlaceholder="Name, MRN, ward or complaint" />;
  }
  if (p.name === "imaging_approval_id") {
    const opts: PickOption[] = approvals.filter((a) => a.action === "imaging_order" && a.status === "approved" && !a.payload.report).map((a) => {
      const pt = patient(a.patient_id);
      return { value: String(a.id), label: String(a.payload.study ?? "Scan"), group: "Signed, not reported", icon: <IconTile icon="radiology" size={30} />,
        facts: [["Patient", pt?.full_name ?? "–"], ["MRN", pt?.mrn ?? "–"], ["Order", `#${a.id}`]] };
    });
    return <Picker value={value} onChange={onChange} options={opts} placeholder="Choose a signed scan order…" empty="No signed scans are waiting for a report." />;
  }
  if (p.name === "bed_id") {
    const opts: PickOption[] = beds.filter((b) => b.status === "cleaning").map((b) => ({ value: String(b.id), label: b.label, group: b.ward,
      icon: <IconTile icon="bed" size={30} />, facts: [["Ward", b.ward], ["Type", b.bed_type], ["Status", "Waiting for cleaning"]] }));
    return <Picker value={value} onChange={onChange} options={opts} placeholder="Choose a bed waiting for cleaning…" empty="No beds are waiting for cleaning." />;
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
  if (p.name === "pathway") {
    return (
      <select value={value} onChange={(e) => onChange(e.target.value)} className={inputCls}>
        <option value="">Choose a pathway…</option>
        {[["sepsis", "Sepsis"], ["stroke", "Stroke"], ["chest_pain", "Chest pain"], ["pe", "Pulmonary embolism"], ["trauma", "Major trauma"]].map(([v, l]) => <option key={v} value={v}>{l}</option>)}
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

export function RunSheet({ target, onClose, onDone }: { target: { agent: string; tool: AgentTool } | null; onClose: () => void; onDone: () => void }) {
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

export function Result({ value, onOpenNote, onApprovals }: {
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

// ---------------------------------------------------------------- home: greeting, shift checklist, quick actions
/** The centred greeting at the top of a home page, with the agent one click away. */
export function Greeting({ primary }: { primary?: React.ReactNode }) {
  const { manifest, user, go, agentLook } = useHeal();
  const first = user.display_name.replace(/^Dr\.?\s*/, "").split(" ")[0];
  return (
    <section className="mx-auto mb-8 flex max-w-2xl flex-col items-center pt-2 text-center animate-rise">
      <IconTile icon={manifest?.manifest.icon ?? "person"} color={roleColor(manifest?.color)} size={48} />
      <p className="mt-4 text-[12px] font-semibold uppercase tracking-[0.06em] text-primary">
        {[manifest?.manifest.department_label, manifest?.display_name].filter(Boolean).join(" · ")}
      </p>
      <h1 className="mt-1 text-display font-bold tracking-[-0.03em]">{greeting()}, {first}</h1>
      {manifest?.manifest.summary && <p className="mt-1 text-muted">{manifest.manifest.summary}</p>}
      <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
        {primary ?? (
          <Button variant="primary" className="h-11 pr-6 pl-1.5 text-[15px]" onClick={() => go("agent")}>
            <span className="grid h-8 w-8 place-items-center rounded-full bg-on-primary/90"><Buddy kind={agentLook.avatar} size={28} /></span>
            Open {agentLook.name}
          </Button>
        )}
      </div>
    </section>
  );
}

export function ShiftCard() {
  const { user, role, manifest } = useHeal();
  const { items, done, toggle, progress } = useShift(user.username, role, manifest?.manifest.group);
  const n = done.filter((i) => i < items.length).length;
  return (
    <Card title="Shift checklist" icon="fact_check" subtitle={`${n} of ${items.length} done today. It shows on your status island.`}
      action={<Ring value={progress} color="var(--c-green)" size={34} stroke={4} label={<span className="text-[10px] font-bold tnum">{Math.round(progress * 100)}</span>} />}
      bodyClass="px-2 pb-2">
      <ul>
        {items.map((label, i) => {
          const on = done.includes(i);
          return (
            <li key={label}>
              <button role="checkbox" aria-checked={on} onClick={() => { toggle(i); if (!on && n + 1 === items.length) toast("Shift checklist complete", "ok", { icon: "celebration", detail: "Nice work. It shows on your status island." }); }}
                className="flex w-full items-center gap-3 rounded-[10px] px-2 py-2 text-left transition-colors hover:bg-ink/[0.03] active:scale-[0.99]">
                <span className={cx("fx-toggle grid h-5 w-5 shrink-0 place-items-center rounded-full border-2 transition-colors", on ? "border-sys-green bg-sys-green text-white" : "border-line-strong")} aria-checked={on}>
                  {on && <Icon name="check" size={14} />}
                </span>
                <span className={cx("flex-1", on && "text-faint line-through")}>{label}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

/** The four tools this role reaches for most, one tap away. */
export function QuickActions() {
  const { manifest, go } = useHeal();
  const { data: tools } = useApi<Tool[]>("/api/tools");
  const shared = new Set(["patients.lookup", "tasks.worklist", "notes.my_drafts"]);
  const mine = (manifest?.manifest.tools ?? []).filter((t) => !shared.has(t)).slice(0, 4)
    .map((n) => tools?.find((t) => t.name === n)).filter((t): t is Tool => !!t);
  if (!mine.length) return null;
  return (
    <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
      {mine.map((t) => (
        <button key={t.name} onClick={() => go("agent", t.name)} title={t.description}
          className="fx-soft lift flex items-center gap-3 rounded-card bg-surface p-3 text-left shadow-card">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-[10px] bg-primary/10 text-primary">
            <Icon name={t.tier === "T2" ? "front_hand" : t.tier === "T0" ? "visibility" : "bolt"} size={19} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate font-semibold">{t.display_name}</span>
            <span className="block truncate text-[12px] text-muted">{t.tier === "T2" ? "Suggests, you sign" : t.tier === "T0" ? "Look up" : "Drafts for you"}</span>
          </span>
        </button>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- team home, for work types without a bespoke screen
export function TeamHome() {
  const { manifest, tasks, role, approvals, go } = useHeal();
  const jobs = teamJobs(tasks, manifest?.department, role);
  const waiting = approvals.filter((a) => a.status === "pending" && a.required_role === role);
  const urgent = jobs.filter((j) => j.payload?.priority && j.payload.priority !== "routine").length;
  return (
    <>
      <Greeting />
      <StatGrid>
        <Stat weight="hero" label="Open team jobs" value={jobs.length} icon="inbox" tone="info" hint={urgent ? `${urgent} urgent` : "None urgent"} />
        <Stat label="Urgent" value={urgent} icon="priority_high" tone={urgent ? "critical" : undefined} />
        <Stat info="Sign-off" label="Waiting for your signature" value={waiting.length} icon="front_hand" tone={waiting.length ? "warn" : undefined} />
        <Stat weight="minor" info="Agent" label="Your agent's tools" value={manifest?.manifest.tools.length ?? 0} icon="construction" />
      </StatGrid>
      <QuickActions />
      <div className="grid gap-5 lg:grid-cols-[3fr_2fr]">
        <div className="space-y-5">
          <Card title="Team jobs" icon="inbox" bodyClass="p-0" action={<Button size="sm" variant="ghost" onClick={() => go("tasks")}>All</Button>}>
            <JobList jobs={jobs} />
          </Card>
          <Card title="To sign" icon="draw" bodyClass="p-0" info="Sign-off"><DraftList /></Card>
        </div>
        <ShiftCard />
      </div>
    </>
  );
}

// ---------------------------------------------------------------- administrator's home
/** The only way an administrator enters another role's workspace: from here, on purpose. Each entry is audited. */
function RoleDoor() {
  const { user, switchWorkType } = useHeal();
  const [q, setQ] = useState("");
  const roles = user.work_types.filter((w) => w.role !== "admin");
  const shown = roles.filter((w) => !q || `${w.display_name} ${w.group ?? ""}`.toLowerCase().includes(q.toLowerCase()));
  const order = ["Doctors", "Nursing", "Diagnostics", "Pharmacy and allied health", "Operations"];
  const groups = [...new Set(shown.map((w) => w.group ?? "Operations"))].sort((a, b) => order.indexOf(a) - order.indexOf(b));
  return (
    <Card className="mb-6" title="Open a role's workspace" icon="switch_account"
      subtitle="See HEAL as that role sees it. You act as that role until you go back to admin, and it is logged."
      action={<input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a role" aria-label="Find a role"
        className="h-8 w-40 rounded-lg bg-well px-3 text-[13px] outline-none placeholder:text-faint focus:ring-2 focus:ring-primary/25" />}>
      <div className="max-h-[300px] space-y-4 overflow-y-auto pr-1 scrollbar-thin">
        {groups.map((g) => (
          <section key={g}>
            <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-faint">{g}</p>
            <div className="flex flex-wrap gap-1.5">
              {shown.filter((w) => (w.group ?? "Operations") === g).map((w) => (
                <button key={w.role} onClick={() => switchWorkType(w.role)}
                  className="fx-soft flex items-center gap-1.5 rounded-full border border-line bg-surface py-1 pr-3 pl-1.5 text-[13px] hover:border-primary/40 hover:bg-primary-soft">
                  <Icon name={w.icon} size={16} className="text-muted" />{w.display_name}
                </button>
              ))}
            </div>
          </section>
        ))}
        {!shown.length && <p className="text-[13px] text-muted">No role matches “{q}”.</p>}
      </div>
    </Card>
  );
}

export function AdminHome() {
  const { agents, approvals, go, encounters } = useHeal();
  const { data: stats } = useApi<StaffStats>("/api/staff/stats");
  const t = stats?.totals;
  const pending = approvals.filter((a) => a.status === "pending");
  const running = agents.filter((a) => a.enabled).length;
  const waitingRoom = encounters.filter((e) => e.department === "ed" && e.status === "waiting").length;
  const online = (stats?.users ?? []).filter((u) => u.online);
  return (
    <>
      <Greeting primary={<Button variant="primary" icon="manage_accounts" className="h-11 px-6 text-[15px]" onClick={() => go("staff")}>Manage staff</Button>} />
      <StatGrid>
        <Stat weight="hero" label="Staff signed in" info="Online" value={t?.online ?? "–"} icon="groups" tone="ok" ring={t ? t.online / Math.max(1, t.active) : undefined} hint={t ? `of ${t.active} accounts` : undefined} />
        <Stat label="Agents running" value={`${running}/${agents.length}`} icon="smart_toy" tone={running < agents.length ? "warn" : "info"} />
        <Stat label="Sign-offs waiting" info="Approval" value={pending.length} icon="front_hand" tone={pending.length ? "warn" : undefined} hint="Across the hospital" />
        <Stat weight="minor" label="Waiting room" value={waitingRoom} icon="chair" hint="You can cover the front desk" />
      </StatGrid>
      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-3">
        {([["staff", "manage_accounts", "Staff", "Accounts, passwords and activity"], ["front-desk", "assignment_ind", "Cover reception", "Register a walk-in when the desk is short"],
          ["governance", "shield_person", "Agent governance", "Pause agents, check what they may do"]] as const).map(([v, icon, label, hint]) => (
          <button key={v} onClick={() => go(v)} className="fx-soft lift flex items-center gap-3 rounded-card bg-surface p-3 text-left shadow-card">
            <IconTile icon={icon} size={36} />
            <span className="min-w-0"><span className="block font-semibold">{label}</span><span className="block truncate text-[12px] text-muted">{hint}</span></span>
          </button>
        ))}
      </div>
      <RoleDoor />
      <div className="grid gap-5 lg:grid-cols-[3fr_2fr]">
        <Card title="On shift now" icon="groups" subtitle="Signed in within the last 12 hours" bodyClass="p-0"
          action={<Button size="sm" variant="ghost" onClick={() => go("staff")}>All staff</Button>}>
          {!stats && <div className="p-4"><Skeleton className="h-16" /></div>}
          {stats && !online.length && <Empty icon="bedtime" title="Nobody else is signed in" />}
          <ul className="divide-y divide-line">
            {online.slice(0, 8).map((u) => (
              <li key={u.id} className="flex items-center gap-3 px-4 py-2.5">
                <span className="h-2 w-2 rounded-full bg-sys-green" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{u.display_name}</span>
                  <span className="block truncate text-[12px] text-muted">{ROLE_LABEL[u.online_as ?? u.role]}</span>
                </span>
                <span className="text-[12px] text-muted tnum">{u.actions_24h} actions today</span>
              </li>
            ))}
          </ul>
        </Card>
        <ShiftCard />
      </div>
    </>
  );
}
