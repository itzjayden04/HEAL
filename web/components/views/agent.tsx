"use client";
// Your own agent. Everyone gets one for the work type they signed in with: it holds the tools that work type uses
// every day, says how far each tool may act on its own, and who signs what it suggests.
import { useEffect, useMemo, useState } from "react";
import { post } from "@/lib/api";
import { greeting } from "@/lib/format";
import { useShift } from "@/lib/shift";
import { approverText, DEPARTMENT_LABEL, ROLE_LABEL } from "@/lib/roles";
import { useHeal } from "@/lib/store";
import { useApi, useLatest } from "@/lib/useApi";
import type { AgentTool, Note, StaffStats, Tool, ToolParam } from "@/lib/types";
import { toast } from "@/lib/toast";
import { Mascot } from "../buddy";
import { NoteSheet } from "../notes";
import { encounterOptions, patientOptions, Picker, type PickOption } from "../picker";
import { Sheet } from "../overlay";
import { DraftList, JobList, teamJobs } from "../shell/Panel";
import { Button, Card, cx, Empty, ErrorNote, Field, Figures, Icon, IconTile, inputCls, PageHeader, Ring, Segmented, Skeleton } from "../ui";
import { GeneAlertStrip, GeneImpact } from "../genes";

/**
 * Two things a tool can be, and no more. HEAL used to carry eight phrasings for this across the agent screens
 * ("Advice, file it if you want", "You sign, pharmacy verifies", "Sends now"…), which asked the reader to hold
 * eight permission levels in mind to use one button. A tool either hands you something to sign, or it reads.
 * The hint carries the difference that matters once you are in the sheet: who signs, and when.
 */
const KIND: Record<string, { label: string; icon: string; color: string; hint: string }> = {
  T0: { label: "Reads only", icon: "visibility", color: "var(--c-blue)", hint: "Looks things up. Changes nothing." },
  T1: { label: "Drafts for you to sign", icon: "edit_document", color: "var(--c-green)", hint: "Writes the paperwork and logs it. Documents still need your signature." },
  T2: { label: "Drafts for you to sign", icon: "front_hand", color: "var(--c-orange)", hint: "Clinical. Nothing happens until the named person signs it." },
};

// MyAgentView used to live here: a second agent screen, reached from nowhere, grouping the same tools under a
// third set of names and showing the Olive mascot once per agent. The role assistant (views/assistant.tsx) is
// the one screen for this, so the dead one is gone rather than left to drift further from it.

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
  const latest = useLatest();
  if (!target) return null;
  const { tool } = target;
  const k = KIND[tool.tier];
  const missing = tool.params.some((p) => p.required && !vals[p.name]);

  async function run() {
    const mine = latest.start();
    setBusy(true); setErr(null); setResult(null);
    try {
      const args = Object.fromEntries(tool.params.map((p) => [p.name, coerce(p, vals[p.name] ?? "")]).filter(([, v]) => v !== undefined));
      const r = await post<{ result: unknown }>(`/api/agents/${target!.agent}/tools/${tool.name}`, { args });
      if (!mine()) return; // the fields changed while this ran: the answer is about the old ones
      setResult(r.result); onDone(); reload();
    } catch (e) { if (mine()) setErr((e as Error).message); } finally { if (mine()) setBusy(false); }
  }

  const res = result as Record<string, unknown> | unknown[] | null;
  // Signing replaces the tool sheet, so there is only ever one sheet on screen.
  if (note) return <NoteSheet key={note.id} note={note} onClose={() => { setNote(null); onClose(); }} />;
  return (
    <Sheet open onClose={onClose} width={560} title={tool.display_name} subtitle={tool.description}>
      <div className="space-y-4">
        <div className="flex items-start gap-3 rounded-card bg-surface p-3 shadow-card">
          <IconTile icon={k.icon} color={k.color} size={30} />
          <div className="min-w-0 text-body">
            <p className="font-semibold">{k.label}</p>
            <p className="text-muted">{k.hint}{tool.approver_role ? ` Signed by ${approverText(tool.approver_role)}.` : ""}</p>
          </div>
        </div>
        {tool.params.length > 0 && (
          <div className="space-y-3 rounded-card bg-surface p-4 shadow-card">
            {tool.params.map((p) => (
              <Field key={p.name} label={LABEL[p.name] ?? p.name.replace(/_/g, " ")} hint={p.required ? undefined : "Optional"}>
                <ParamInput p={p} value={vals[p.name] ?? ""} onChange={(v) => {
                  // Changing any field (the patient above all) makes the result on screen belong to someone
                  // else. Clear it, and stop the answer of the run already out from landing here.
                  setVals({ ...vals, [p.name]: v }); setResult(null); setNote(null); setErr(null); latest.cancel();
                }} />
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
        <pre className="max-h-64 overflow-auto whitespace-pre-wrap rounded-lg bg-well p-3 text-body leading-5">{String(v.body)}</pre>
        <Button variant="primary" icon="draw" className="w-full" onClick={() => onOpenNote(v.note_id as number, String(v.body), String(v.title))}>Read, edit and sign</Button>
      </div>
    );
  }
  if (typeof v.approval_id === "number") {
    return (
      <div className="space-y-3 rounded-card border border-t2-line bg-t2-bg/60 p-4">
        <p className="flex items-center gap-1.5 font-semibold text-t2"><Icon name="front_hand" size={18} fill /> Suggestion drafted. Nothing happens until it is signed.</p>
        <p className="text-ink-2">Waiting for {String(v.waiting_for ?? "sign-off")}.</p>
        <Button icon="task_alt" onClick={onApprovals}>Open sign-offs</Button>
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
    <dl className="grid grid-cols-[minmax(90px,auto)_1fr] gap-x-3 gap-y-0.5 text-body">
      {Object.entries(obj).filter(([k]) => !k.endsWith("_id") || k === "encounter_id").map(([k, val]) => (
        <div key={k} className="contents"><dt className="text-muted">{k.replace(/_/g, " ")}</dt><dd className="min-w-0 break-words">{show(val)}</dd></div>
      ))}
    </dl>
  );
}

// ---------------------------------------------------------------- home: greeting, shift checklist, quick actions
/**
 * The line at the top of a home page: where you are, then the action. It used to be about 300px of centred
 * greeting, so a porter scrolled past it to reach their first job. Left-aligned and two lines now.
 */
export function Greeting({ primary }: { primary?: React.ReactNode }) {
  const { manifest, user, go, agentLook } = useHeal();
  const label = manifest?.display_name ?? "";
  const bare = user.display_name.replace(/^Dr\.?\s*/, "").trim();
  const first = bare.split(" ")[0];
  // "Good afternoon, Sample" is worse than no name at all, and so is a name that only repeats the work type.
  const named = Boolean(first) && first.toLowerCase() !== "sample" && !label.toLowerCase().includes(bare.toLowerCase());
  return (
    <section className="mb-6 flex flex-wrap items-end justify-between gap-4 animate-rise">
      <div className="min-w-0">
        <p className="text-caption font-semibold uppercase tracking-[0.06em] text-muted">
          {[manifest?.manifest.department_label, label].filter(Boolean).join(" · ")}
        </p>
        <h1 className="mt-0.5 text-heading font-bold tracking-[-0.02em]">{greeting()}{named ? `, ${first}` : ""}</h1>
        {manifest?.manifest.summary && <p className="mt-0.5 max-w-2xl text-muted">{manifest.manifest.summary}</p>}
      </div>
      {primary ?? (
        <Button variant="primary" className="pr-5 pl-1.5" onClick={() => go("agent")}>
          <span className="grid h-7 w-7 place-items-center rounded-full bg-on-primary/90"><Mascot size={24} /></span>
          Open {agentLook.name}
        </Button>
      )}
    </section>
  );
}

export function ShiftCard() {
  const { user, role, manifest } = useHeal();
  const { items, done, toggle, progress } = useShift(user.username, role, manifest?.manifest.group);
  const n = done.filter((i) => i < items.length).length;
  return (
    <Card title="Handover checklist" icon="fact_check" subtitle={`${n} of ${items.length} done today. Yours, on this computer.`}
      action={<Ring value={progress} color="var(--c-green)" size={34} stroke={4} label={<span className="text-caption font-bold tnum">{Math.round(progress * 100)}</span>} />}
      bodyClass="px-2 pb-2">
      <ul>
        {items.map((label, i) => {
          const on = done.includes(i);
          return (
            <li key={label}>
              <button role="checkbox" aria-checked={on} onClick={() => { toggle(i); if (!on && n + 1 === items.length) toast("Handover checklist complete", "ok", { icon: "celebration" }); }}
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
            <span className="block truncate text-caption text-muted">{t.tier === "T0" ? "Reads only" : "Drafts for you to sign"}</span>
          </span>
        </button>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- team home, for work types without a bespoke screen
const CLINICAL_GROUPS = new Set(["Doctors", "Nursing", "Pharmacy and allied health"]);

export function TeamHome() {
  const { manifest, tasks, role, approvals, go, user } = useHeal();
  const clinical = CLINICAL_GROUPS.has(user.work_types.find((w) => w.role === role)?.group ?? "");
  const jobs = teamJobs(tasks, manifest?.department, role);
  const waiting = approvals.filter((a) => a.status === "pending" && a.required_role === role);
  const urgent = jobs.filter((j) => j.payload?.priority && j.payload.priority !== "routine").length;
  return (
    <>
      <Greeting />
      {clinical && <GeneAlertStrip title="Gene alerts in the hospital" />}
      <Figures items={[
        { label: "Open team jobs", value: jobs.length },
        { label: "Urgent", value: urgent, tone: urgent ? "critical" : undefined },
        { label: "Waiting for your signature", value: waiting.length, info: "Sign-off", tone: waiting.length ? "warn" : undefined },
        { label: "Your agent's tools", value: manifest?.manifest.tools.length ?? 0, info: "Agent" },
      ]} />
      <QuickActions />
      <div className="grid gap-5 @4xl/page:grid-golden">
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
        className="h-8 w-40 rounded-lg bg-well px-3 text-body placeholder:text-faint" />}>
      <div className="max-h-[300px] space-y-4 overflow-y-auto pr-1 scrollbar-thin">
        {groups.map((g) => (
          <section key={g}>
            <p className="mb-1.5 text-caption font-semibold uppercase tracking-[0.06em] text-faint">{g}</p>
            <div className="flex flex-wrap gap-1.5">
              {shown.filter((w) => (w.group ?? "Operations") === g).map((w) => (
                <button key={w.role} onClick={() => switchWorkType(w.role)}
                  className="fx-soft flex items-center gap-1.5 rounded-full border border-line bg-surface py-1 pr-3 pl-1.5 text-body hover:border-primary/40 hover:bg-primary-soft">
                  <Icon name={w.icon} size={16} className="text-muted" />{w.display_name}
                </button>
              ))}
            </div>
          </section>
        ))}
        {!shown.length && (
          <p className="text-body text-muted">
            {!roles.length ? "No other work types on this account." : q ? `No work type matches “${q}”.` : "No other work types on this account."}
          </p>
        )}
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
      <Greeting primary={<Button variant="primary" icon="manage_accounts" className="h-11 px-6 text-title" onClick={() => go("staff")}>Manage staff</Button>} />
      <Figures items={[
        // "–" said nothing while the figure was on its way and nothing when it was genuinely none. The number
        // waits for the answer, and the line underneath says which it was.
        { label: "Staff signed in", value: t ? t.online : "…", info: "Online",
          hint: !t ? "Counting" : t.online ? `of ${t.active} accounts` : "Nobody in the last 12 hours" },
        { label: "Agents running", value: `${running}/${agents.length}`, tone: running < agents.length ? "warn" : undefined },
        { label: "Sign-offs waiting", value: pending.length, info: "Sign-off", tone: pending.length ? "warn" : undefined, hint: "Across the hospital" },
        { label: "Waiting room", value: waitingRoom, hint: "You can cover the front desk" },
      ]} />
      <GeneImpact />
      {/* No tile row for Staff, Cover reception and Agent governance: two of the three were sidebar items an
          inch to the left, and the third is reached from the figures above. */}
      <RoleDoor />
      <div className="grid gap-5 @4xl/page:grid-golden">
        <Card title="On shift now" icon="groups" subtitle="Signed in within the last 12 hours" bodyClass="p-0"
          action={<Button size="sm" variant="ghost" onClick={() => go("staff")}>All staff</Button>}>
          {!stats && <div className="p-4"><Skeleton className="h-16" /></div>}
          {stats && !online.length && (
            <Empty icon="bedtime" title="No one signed in in the last 12 hours">
              Overnight this is normal. Accounts and shifts are on the staff page.
            </Empty>
          )}
          <ul className="divide-y divide-line">
            {online.slice(0, 8).map((u) => (
              <li key={u.id} className="flex items-center gap-3 px-4 py-2.5">
                <span className="h-2 w-2 rounded-full bg-sys-green" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{u.display_name}</span>
                  <span className="block truncate text-caption text-muted">{ROLE_LABEL[u.online_as ?? u.role]}</span>
                </span>
                <span className="text-caption text-muted tnum">{u.actions_24h} actions today</span>
              </li>
            ))}
          </ul>
        </Card>
        <ShiftCard />
      </div>
    </>
  );
}
