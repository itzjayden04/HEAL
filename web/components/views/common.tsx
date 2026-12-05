"use client";
import { Fragment, useEffect, useState } from "react";
import { patch } from "@/lib/api";
import { ago, clock, titleCase } from "@/lib/format";
import { DEPARTMENT_LABEL, ROLE_LABEL } from "@/lib/roles";
import { useHeal } from "@/lib/store";
import { useApi } from "@/lib/useApi";
import type { AuditEntry, Task, Tier } from "@/lib/types";
import { ApprovalCard } from "../clinical";
import {
  Avatar, Button, Card, cx, Empty, ErrorNote, Icon, PageHeader, Pill, SearchInput, Segmented, Skeleton, Tabs, TierBadge, tableCls } from "../ui";

// ---------------------------------------------------------------- approvals
export function Approvals() {
  const { approvals, role, param, pending } = useHeal();
  const [tab, setTab] = useState<"mine" | "others" | "decided">("mine");
  const others = approvals.filter((a) => a.status === "pending" && a.required_role !== role);
  const decided = approvals.filter((a) => a.status !== "pending").sort((a, b) => +new Date(b.decided_at!) - +new Date(a.decided_at!));
  const list = tab === "mine" ? pending : tab === "others" ? others : decided;

  useEffect(() => {
    if (!param) return;
    const a = approvals.find((x) => String(x.id) === param);
    if (a) setTab(a.status !== "pending" ? "decided" : a.required_role === role ? "mine" : "others");
    setTimeout(() => document.getElementById(`approval-${param}`)?.scrollIntoView({ behavior: "smooth", block: "center" }), 80);
  }, [param]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader
        eyebrow="Human in the loop"
        title="Approvals"
        info="Approval"
        subtitle="Agents can only suggest clinical actions. Each one waits here until the right clinician approves or rejects it."
      />
      <Tabs className="mb-5" value={tab} onChange={setTab} tabs={[
        { id: "mine", label: "For you", count: pending.length },
        { id: "others", label: "Waiting on others", count: others.length },
        { id: "decided", label: "Decided", count: decided.length },
      ]} />
      {list.length === 0 ? (
        <Card>
          <Empty icon="verified" title={tab === "mine" ? "Nothing waiting for you" : "Nothing here"}>
            {tab === "mine" ? "Every suggestion for your role has been reviewed. New ones appear here as agents draft them." : "No suggestions in this list."}
          </Empty>
        </Card>
      ) : (
        <div className="space-y-3">
          {list.map((a) => (
            <div key={a.id} id={`approval-${a.id}`} className={cx("rounded-xl", String(a.id) === param && "ring-2 ring-primary/30 ring-offset-2 ring-offset-canvas")}>
              <ApprovalCard a={a} compact={tab === "decided"} />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- task inbox
// Compact rows first (what, for whom, how long it has waited); pick one to see everything about it on the right.
const STAGES: { id: string; label: string; icon: string }[] = [
  { id: "pending", label: "To do", icon: "radio_button_unchecked" },
  { id: "in_progress", label: "In progress", icon: "progress_activity" },
  { id: "blocked", label: "Waiting on other work", icon: "lock" },
  { id: "done", label: "Done", icon: "check_circle" },
];
const PRIO_RANK = { stat: 0, urgent: 1, routine: 2 } as const;
const PRIO_DOT = { stat: "bg-sys-red", urgent: "bg-sys-orange", routine: "bg-line-strong" } as const;

export function TaskInbox() {
  const { tasks, role, encounters, patient, reload, persona, go, param } = useHeal();
  const [scope, setScope] = useState<"mine" | "all">(() => (tasks.some((t) => t.assigned_role === role) ? "mine" : "all"));
  const [q, setQ] = useState("");
  const [sel, setSel] = useState<number | null>(param && /^\d+$/.test(param) ? Number(param) : null);
  const [showDone, setShowDone] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const who = (t: Task) => patient(encounters.find((e) => e.id === t.encounter_id)?.patient_id);
  const shown = tasks.filter((t) => (scope === "all" || t.assigned_role === role)
    && words.every((w) => `${t.title} ${who(t)?.full_name ?? ""} ${t.department} ${t.payload?.details ?? ""}`.toLowerCase().includes(w)));
  const title = (id: number) => tasks.find((t) => t.id === id)?.title ?? `Task ${id}`;
  const current = tasks.find((t) => t.id === sel) ?? null;

  async function move(t: Task, status: string) {
    setErr(null);
    try { await patch(`/api/tasks/${t.id}`, { status, changed_by: persona.name, role }); await reload(); }
    catch (e) { setErr((e as Error).message); }
  }
  const actionFor = (t: Task) => t.assigned_role !== role ? null
    : t.status === "pending" ? <Button size="sm" icon="play_arrow" onClick={(e) => { e.stopPropagation(); move(t, "in_progress"); }}>Start</Button>
    : t.status === "in_progress" ? <Button size="sm" variant="approve-soft" icon="check" onClick={(e) => { e.stopPropagation(); move(t, "done"); }}>Done</Button> : null;

  return (
    <>
      <PageHeader eyebrow="Work across departments" title="Task inbox" info="Task inbox" subtitle="Pick a job to see everything about it. Jobs unlock by themselves when the work they wait on is done."
        actions={<Segmented value={scope} onChange={setScope} options={[
          { id: "mine", label: "Mine", count: tasks.filter((t) => t.assigned_role === role && t.status !== "done").length },
          { id: "all", label: "Everyone", count: tasks.filter((t) => t.status !== "done").length },
        ]} />} />
      {err && <div className="mb-4"><ErrorNote error={err} /></div>}
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_380px]">
        <div className="space-y-4">
          <SearchInput value={q} onChange={setQ} placeholder="Find a job, patient or team" className="max-w-sm" />
          {STAGES.map((st) => {
            const items = shown.filter((t) => t.status === st.id)
              .sort((a, b) => PRIO_RANK[a.payload?.priority ?? "routine"] - PRIO_RANK[b.payload?.priority ?? "routine"] || a.id - b.id);
            if (!items.length) return null;
            const folded = st.id === "done" && !showDone;
            return (
              <section key={st.id}>
                <h2 className="mb-1.5 flex items-center gap-2 px-1 text-[12px] font-semibold text-ink-2">
                  <Icon name={st.icon} size={16} className="text-faint" />{st.label}<span className="text-faint tnum">{items.length}</span>
                  {st.id === "done" && <button onClick={() => setShowDone(!showDone)} className="ml-auto text-[12px] font-semibold text-primary">{showDone ? "Hide" : "Show"}</button>}
                </h2>
                {!folded && (
                  <ul className="overflow-hidden rounded-card bg-surface shadow-card">
                    {items.map((t) => {
                      const p = who(t);
                      const pr = t.payload?.priority ?? "routine";
                      return (
                        <li key={t.id}>
                          <div role="button" tabIndex={0} onClick={() => setSel(sel === t.id ? null : t.id)} onKeyDown={(e) => e.key === "Enter" && setSel(t.id)}
                            className={cx("flex cursor-pointer items-center gap-3 border-b border-line/60 px-3.5 py-2.5 transition-colors last:border-0", sel === t.id ? "bg-primary/10" : "hover:bg-canvas")}>
                            <span className={cx("h-2 w-2 shrink-0 rounded-full", PRIO_DOT[pr])} title={pr} />
                            <span className="min-w-0 flex-1">
                              <span className={cx("block truncate text-[13.5px] font-medium", t.status === "done" && "text-muted line-through")}>{t.title}</span>
                              <span className="block truncate text-[12px] text-muted">{[p?.full_name, t.assigned_role ? ROLE_LABEL[t.assigned_role] : null].filter(Boolean).join(" · ")}</span>
                            </span>
                            {t.created_at && t.status !== "done" && <span className="shrink-0 text-[11.5px] text-faint tnum">{ago(t.created_at)}</span>}
                            <span className="shrink-0">{actionFor(t)}</span>
                          </div>
                          {sel === t.id && <div className="border-b border-line/60 bg-canvas px-4 py-3 lg:hidden"><TaskDetail t={t} title={title} /></div>}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            );
          })}
          {!shown.length && <Empty icon="inbox" title={q ? "Nothing matches" : "No jobs"}>{q ? "Try other words." : "Requests other teams send you land here."}</Empty>}
        </div>
        <aside className="sticky top-2 hidden lg:block">
          {current ? (
            <div className="rounded-card bg-surface p-4 shadow-card animate-rise">
              <TaskDetail t={current} title={title} />
              <div className="mt-4 flex flex-wrap gap-2">
                {actionFor(current)}
                {who(current) && <Button size="sm" icon="person" onClick={() => go("patient", who(current)!.id)}>Open patient</Button>}
              </div>
            </div>
          ) : (
            <div className="grid h-48 place-items-center rounded-card border border-dashed border-line-strong text-center text-[13px] text-muted">
              <div><Icon name="touch_app" size={28} className="text-faint" /><p className="mt-1">Pick a job to see its details</p></div>
            </div>
          )}
        </aside>
      </div>
    </>
  );
}

function TaskDetail({ t, title }: { t: Task; title: (id: number) => string }) {
  const { encounters, patient, bed } = useHeal();
  const enc = encounters.find((e) => e.id === t.encounter_id);
  const p = patient(enc?.patient_id);
  const b = bed(enc?.bed_id);
  const pr = t.payload?.priority ?? "routine";
  const facts: [string, React.ReactNode][] = [
    ["Status", STAGES.find((s) => s.id === t.status)?.label ?? t.status],
    ["Priority", <span key="p" className="inline-flex items-center gap-1.5 capitalize"><span className={cx("h-2 w-2 rounded-full", PRIO_DOT[pr])} />{pr === "stat" ? "Now (stat)" : pr}</span>],
    ["For", t.assigned_role ? ROLE_LABEL[t.assigned_role] ?? t.assigned_role : titleCase(t.assigned_agent ?? "–")],
    ["Team", DEPARTMENT_LABEL[t.department] ?? t.department],
    ["Patient", p ? `${p.full_name} (${p.mrn})` : "–"],
    ["Where", b ? `${b.ward} ${b.label}` : enc ? DEPARTMENT_LABEL[enc.department] ?? enc.department : "–"],
    ["Asked by", t.payload?.requested_by ?? (t.assigned_agent ? titleCase(t.assigned_agent) : "–")],
    ["Created", t.created_at ? `${clock(t.created_at)}, ${ago(t.created_at)}` : "–"],
  ];
  return (
    <div>
      <div className="flex items-start gap-2">
        <p className={cx("min-w-0 flex-1 text-[15px] leading-5 font-semibold", t.status === "done" && "text-muted line-through")}>{t.title}</p>
        <TierBadge tier={t.tier} short />
      </div>
      <dl className="mt-3 grid grid-cols-[88px_1fr] gap-x-3 gap-y-1.5 text-[12.5px]">
        {facts.map(([k, v]) => <Fragment key={k}><dt className="text-muted">{k}</dt><dd className="min-w-0 break-words">{v}</dd></Fragment>)}
      </dl>
      {t.payload?.details && (
        <div className="mt-3 rounded-[10px] bg-well px-3 py-2">
          <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-faint">Details</p>
          <p className="mt-0.5 whitespace-pre-wrap text-[12.5px] text-ink-2">{t.payload.details}</p>
        </div>
      )}
      {t.depends_on.length > 0 && (
        <p className="mt-3 flex items-start gap-1.5 text-[12px] text-muted"><Icon name="link" size={14} className="mt-px" />
          {t.status === "blocked" ? "Waiting on" : "Was waiting on"} {t.depends_on.map(title).join(", ").toLowerCase()}</p>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- audit log
export function AuditLog() {
  const { data, error, loading } = useApi<AuditEntry[]>("/api/audit?limit=300");
  const [who, setWho] = useState<"all" | "agent" | "human">("all");
  const [tier, setTier] = useState<Tier | "all">("all");
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<number | null>(null);
  const rows = (data ?? []).filter((e) => (who === "all" || e.actor_type === who) && (tier === "all" || e.tier === tier)
    && (!q || `${e.actor} ${e.action} ${e.role}`.toLowerCase().includes(q.toLowerCase())));

  return (
    <>
      <PageHeader eyebrow="Governance" title="Audit log" info="Audit log" subtitle="Every agent tool call and every human decision, append-only." />
      <Card bodyClass="">
        <div className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-3">
          <Segmented value={who} onChange={setWho} options={[{ id: "all", label: "Everyone" }, { id: "agent", label: "Agents" }, { id: "human", label: "Humans" }]} />
          <Segmented value={tier} onChange={setTier} options={[{ id: "all", label: "All tiers" }, { id: "T1", label: "T1" }, { id: "T2", label: "T2" }, { id: "T3", label: "T3" }]} />
          <SearchInput value={q} onChange={setQ} placeholder="Filter actor or action" className="w-full sm:ml-auto sm:w-64" />
        </div>
        {error && <div className="p-4"><ErrorNote error={error} /></div>}
        {loading && !data && <div className="space-y-2 p-4">{[0, 1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-9" />)}</div>}
        <div className="overflow-x-auto">
          <table className={cx(tableCls, "min-w-[720px]")}>
            <thead>
              <tr>
                <th>Time</th><th>Actor</th><th>Action</th>
                <th>Entity</th><th>Tier</th><th />
              </tr>
            </thead>
            <tbody className="stagger-rows">
              {rows.map((e) => (
                <Fragment key={e.id}>
                  <tr onClick={() => setOpen(open === e.id ? null : e.id)} className="cursor-pointer hover:bg-canvas">
                    <td className="text-muted tnum">{clock(e.ts)}</td>
                    <td>
                      <span className="flex items-center gap-2">
                        {e.actor_type === "agent" ? <span className="grid h-6 w-6 place-items-center rounded-full bg-t1-bg text-t1"><Icon name="smart_toy" size={14} /></span>
                          : e.actor_type === "system" ? <span className="grid h-6 w-6 place-items-center rounded-full bg-well text-muted"><Icon name="settings" size={14} /></span>
                          : <Avatar name={e.actor} size={24} />}
                        <span className="font-medium">{e.actor_type === "agent" ? titleCase(e.actor) : e.actor}</span>
                        {e.role && <span className="text-[12px] text-muted">{ROLE_LABEL[e.role] ?? e.role}</span>}
                      </span>
                    </td>
                    <td><code className="rounded bg-well px-1.5 py-0.5 font-mono text-[12px] text-ink-2">{e.action}</code></td>
                    <td className="text-muted">{e.entity ? `${e.entity} #${e.entity_id}` : "–"}</td>
                    <td>{e.tier && <TierBadge tier={e.tier} short />}</td>
                    <td className="text-right"><Icon name={open === e.id ? "expand_less" : "expand_more"} size={18} className="text-faint" /></td>
                  </tr>
                  {open === e.id && (
                    <tr className="bg-canvas">
                      <td colSpan={6} className="px-4 py-3">
                        <pre className="overflow-x-auto rounded-lg bg-[#0f172a] p-3 font-mono text-[12px] leading-5 text-slate-200">{JSON.stringify(e.details, null, 2)}</pre>
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
          {data && rows.length === 0 && <Empty icon="receipt_long" title="No entries">Try another filter.</Empty>}
        </div>
      </Card>
    </>
  );
}
