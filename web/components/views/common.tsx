"use client";
import { Fragment, useEffect, useState } from "react";
import { patch } from "@/lib/api";
import { ago, clock, titleCase } from "@/lib/format";
import { DEPARTMENT_LABEL, ROLE_LABEL } from "@/lib/roles";
import { useHeal } from "@/lib/store";
import { useApi } from "@/lib/useApi";
import type { AuditEntry, Task, Tier } from "@/lib/types";
import { ApprovalCard } from "../clinical";
import { buildNotes } from "../shell/notifications";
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

// ---------------------------------------------------------------- task inbox (kanban)
const COLUMNS: { id: string; label: string; icon: string }[] = [
  { id: "blocked", label: "Blocked", icon: "lock" },
  { id: "pending", label: "To do", icon: "radio_button_unchecked" },
  { id: "in_progress", label: "In progress", icon: "progress_activity" },
  { id: "done", label: "Done", icon: "check_circle" },
];

export function TaskInbox() {
  const { tasks, role, encounters, patient, reload, persona } = useHeal();
  const [scope, setScope] = useState<"mine" | "all">(() => (tasks.some((t) => t.assigned_role === role) ? "mine" : "all"));
  const [err, setErr] = useState<string | null>(null);
  const shown = tasks.filter((t) => scope === "all" || t.assigned_role === role);
  const title = (id: number) => tasks.find((t) => t.id === id)?.title ?? `Task ${id}`;

  async function move(t: Task, status: string) {
    setErr(null);
    try { await patch(`/api/tasks/${t.id}`, { status, changed_by: persona.name, role }); await reload(); }
    catch (e) { setErr((e as Error).message); }
  }

  return (
    <>
      <PageHeader eyebrow="Work across departments" title="Task inbox" info="Task inbox" subtitle="Tasks unlock automatically when the work they depend on is done."
        actions={<Segmented value={scope} onChange={setScope} options={[
          { id: "mine", label: "Mine", count: tasks.filter((t) => t.assigned_role === role && t.status !== "done").length },
          { id: "all", label: "Everyone", count: tasks.filter((t) => t.status !== "done").length },
        ]} />} />
      {err && <div className="mb-4"><ErrorNote error={err} /></div>}
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        {COLUMNS.map((c) => {
          const items = shown.filter((t) => t.status === c.id);
          return (
            <section key={c.id} className="min-w-0 rounded-xl bg-well/60 p-2">
              <h2 className="flex items-center gap-2 px-2 py-2 text-[12px] font-semibold text-ink-2">
                <Icon name={c.icon} size={16} className="text-faint" /> {c.label}
                <span className="ml-auto text-faint tnum">{items.length}</span>
              </h2>
              <div className="space-y-2">
                {items.length === 0 && <p className="px-2 py-4 text-center text-[12px] text-faint">Empty</p>}
                {items.map((t) => {
                  const enc = encounters.find((e) => e.id === t.encounter_id);
                  const p = patient(enc?.patient_id);
                  const mine = t.assigned_role === role;
                  return (
                    <article key={t.id} className="animate-rise rounded-lg border border-line bg-surface p-3 shadow-card">
                      <div className="flex items-center justify-between gap-2 text-[11px] text-muted">
                        <span>{DEPARTMENT_LABEL[t.department] ?? t.department}</span>
                        <TierBadge tier={t.tier} short />
                      </div>
                      <p className={cx("mt-1 font-medium", t.status === "done" && "text-muted line-through")}>{t.title}</p>
                      {p && <p className="mt-0.5 text-[12px] text-muted">{p.full_name}</p>}
                      {t.depends_on.length > 0 && t.status === "blocked" && (
                        <p className="mt-2 flex items-start gap-1.5 rounded-md bg-canvas px-2 py-1.5 text-[11.5px] text-muted">
                          <Icon name="link" size={14} className="mt-px" /> Waiting on {t.depends_on.map(title).join(", ").toLowerCase()}
                        </p>
                      )}
                      <div className="mt-2.5 flex items-center justify-between">
                        <span className="flex items-center gap-1.5 text-[11.5px] text-muted">
                          {t.assigned_agent ? <Icon name="smart_toy" size={14} /> : <Icon name="person" size={14} />}
                          {t.assigned_role ? ROLE_LABEL[t.assigned_role] : titleCase(t.assigned_agent ?? "")}
                        </span>
                        {mine && t.status === "pending" && <Button size="sm" onClick={() => move(t, "in_progress")}>Start</Button>}
                        {mine && t.status === "in_progress" && <Button size="sm" variant="approve-soft" icon="check" onClick={() => move(t, "done")}>Done</Button>}
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>
          );
        })}
      </div>
    </>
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

// ---------------------------------------------------------------- notifications page
export function Notifications() {
  const h = useHeal();
  const { data: audit } = useApi<AuditEntry[]>(`/api/activity?limit=100&t=${h.approvals.length}`);
  const [kind, setKind] = useState<"all" | "critical" | "approval" | "update">("all");
  const notes = buildNotes(h, audit ?? []);
  const shown = notes.filter((n) => kind === "all" || n.kind === kind);
  const count = (k: string) => notes.filter((n) => n.kind === k).length;

  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader eyebrow="Inbox" title="Notifications" subtitle="Safety blocks first, then what needs you, then everything else." />
      <Tabs className="mb-4" value={kind} onChange={setKind} tabs={[
        { id: "all", label: "All", count: notes.length }, { id: "critical", label: "Critical", count: count("critical") },
        { id: "approval", label: "Needs you", count: count("approval") }, { id: "update", label: "Updates", count: count("update") },
      ]} />
      <Card bodyClass="">
        {shown.length === 0 && <Empty title="You’re all caught up" />}
        <ul className="divide-y divide-line">
          {shown.map((n) => (
            <li key={n.id} className="flex gap-4 px-5 py-4">
              <span className={cx("grid h-9 w-9 shrink-0 place-items-center rounded-full",
                n.kind === "critical" ? "bg-critical-bg text-critical" : n.kind === "approval" ? "bg-t2-bg text-t2" : "bg-well text-muted")}>
                <Icon name={n.icon} size={18} />
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-start justify-between gap-3">
                  <p className={cx("font-medium", n.kind === "critical" && "text-critical")}>{n.title}</p>
                  <span className="shrink-0 text-[12px] text-faint tnum">{ago(n.ts)}</span>
                </div>
                <p className="mt-0.5 text-muted">{n.body}</p>
                {(n.approvalId || n.patientId) && (
                  <div className="mt-2.5 flex gap-2">
                    {n.approvalId && <Button size="sm" variant={n.kind === "approval" ? "primary" : "secondary"} onClick={() => h.go("approvals", n.approvalId)}>Review</Button>}
                    {n.patientId && <Button size="sm" variant="ghost" onClick={() => h.go("patient", n.patientId!)}>Open patient</Button>}
                  </div>
                )}
              </div>
            </li>
          ))}
        </ul>
      </Card>
      {count("critical") > 0 && <p className="mt-3 flex items-center gap-1.5 text-[12px] text-muted"><Pill tone="critical">Critical</Pill> items stay pinned until someone rejects the blocked suggestion.</p>}
    </div>
  );
}
