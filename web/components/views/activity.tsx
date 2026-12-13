"use client";
// Log (view id "activity"): what happened around you, in plain words. Every role has it. Your own actions, your work type's,
// your agents' runs and your team's jobs (an administrator sees the whole hospital). The full, technical
// audit log stays with the administrator.
import { Fragment, useMemo, useState } from "react";
import { clock, titleCase } from "@/lib/format";
import { ROLE_LABEL } from "@/lib/roles";
import { useHeal } from "@/lib/store";
import { useApi } from "@/lib/useApi";
import type { AuditEntry } from "@/lib/types";
import { Mascot } from "../buddy";
import {
  Avatar, Card, cx, Empty, ErrorNote, Facts, Icon, PageHeader, SearchInput, Segmented, Skeleton, Stat, StatGrid, TierBadge, tableCls,
} from "../ui";

const VERB: Record<string, [string, string]> = {
  "approval.approved": ["task_alt", "Approved a suggestion"], "approval.rejected": ["cancel", "Rejected a suggestion"],
  "approval.requested": ["front_hand", "Asked for a sign-off"], "patient.registered": ["person_add", "Registered a patient"],
  "vitals.recorded": ["monitor_heart", "Recorded vitals"], "note.signed": ["draw", "Signed a document"],
  "report.signed": ["radiology", "Signed a report"], "order.verified": ["medication", "Verified an order"],
  "task.in_progress": ["play_arrow", "Started a job"], "task.done": ["check_circle", "Finished a job"],
  "task.pending": ["undo", "Put a job back"], "task.created": ["add_task", "Added a task"], "task.edited": ["edit_note", "Updated a task"], "task.blocked": ["lock", "Job blocked"],
  "user.signed_in": ["login", "Signed in"], "user.work_type": ["swap_horiz", "Switched workspace"],
  "user.created": ["person_add", "Created a staff account"], "user.password_set": ["key", "Set a password"],
  "user.password_viewed": ["visibility", "Viewed a password"], "agent.enabled": ["play_circle", "Resumed an agent"],
  "agent.disabled": ["pause_circle", "Paused an agent"], "agent.personalised": ["waving_hand", "Personalised an agent"],
};

function describe(e: AuditEntry): { icon: string; text: string } {
  if (e.action.startsWith("tool.")) return { icon: "bolt", text: `Ran ${titleCase(e.action.slice(5).replace(/[._]/g, " "))}` };
  const v = VERB[e.action];
  return v ? { icon: v[0], text: v[1] } : { icon: "radio_button_checked", text: titleCase(e.action.replace(/[._]/g, " ")) };
}

const ENTITY: Record<string, string> = { user: "Account", task: "Job", approval: "Sign-off", patient: "Patient", encounter: "Visit",
  note: "Document", agent: "Agent", bed: "Bed" };
const about = (e: AuditEntry) => (e.entity ? `${ENTITY[e.entity] ?? titleCase(e.entity)}${e.entity_id ? ` #${e.entity_id}` : ""}` : "–");

export const day = (ts: string) => {
  const d = new Date(ts); const today = new Date();
  const y = new Date(); y.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return "Today";
  if (d.toDateString() === y.toDateString()) return "Yesterday";
  return d.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "short" });
};

type Who = "all" | "me" | "agents" | "team";

export function ActivityLog() {
  const h = useHeal();
  const { data, error, loading } = useApi<AuditEntry[]>(`/api/activity?limit=300&t=${h.approvals.length}-${h.tasks.length}`);
  const [who, setWho] = useState<Who>("all");
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<number | null>(null);
  const myAgents = new Set(h.manifest?.manifest.agents ?? []);
  const all = data ?? [];
  // Every agent is Olive; another team's is named with its team ("Olive · Pharmacist").
  const agentOf = (name: string) => h.agents.find((a) => a.name === name)?.display_name ?? "Olive";
  const isMe = (e: AuditEntry) => e.actor === h.user.display_name;
  const isAgent = (e: AuditEntry) => e.actor_type === "agent";
  const rows = all.filter((e) => (who === "all" || (who === "me" ? isMe(e) : who === "agents" ? isAgent(e) : !isMe(e) && !isAgent(e)))
    && (!q || `${e.actor} ${describe(e).text} ${e.role ?? ""} ${e.entity ?? ""}`.toLowerCase().includes(q.toLowerCase())));
  const groups = useMemo(() => {
    const m = new Map<string, AuditEntry[]>();
    for (const e of rows) { const k = day(e.ts); m.set(k, [...(m.get(k) ?? []), e]); }
    return [...m.entries()];
  }, [rows]);
  const today = all.filter((e) => day(e.ts) === "Today");

  return (
    <>
      <PageHeader eyebrow="Your work" title="Log" info="Log" subtitle={h.role === "admin"
        ? "Everything that happened across the hospital, in plain words. The audit log keeps the technical record."
        : "What you, your agent and your team did, newest first."} />
      <StatGrid>
        <Stat weight="hero" label="Your actions today" value={today.filter(isMe).length} icon="person_check" tone="info" hint={`${all.filter(isMe).length} in this log`} />
        <Stat label="Agent runs today" value={today.filter(isAgent).length} icon="smart_toy" />
        <Stat label="Sent for sign-off" value={today.filter((e) => e.tier === "T2").length} icon="front_hand" tone="warn" />
        <Stat weight="minor" label="Team events today" value={today.filter((e) => !isMe(e) && !isAgent(e)).length} icon="groups" />
      </StatGrid>
      <Card bodyClass="">
        <div className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-3">
          <Segmented value={who} onChange={setWho} options={[
            { id: "all", label: "Everything", count: all.length }, { id: "me", label: "Me" },
            { id: "agents", label: "Agents" }, { id: "team", label: h.role === "admin" ? "Staff" : "My team" },
          ]} />
          <SearchInput value={q} onChange={setQ} placeholder="Filter by person or action" className="w-full sm:ml-auto sm:w-64" />
        </div>
        {error && <div className="p-4"><ErrorNote error={error} /></div>}
        {loading && !data && <div className="space-y-2 p-4">{[0, 1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-10" />)}</div>}
        {/* Phones: one labelled card per entry. */}
        <div className="divide-y divide-line sm:hidden">
          {groups.map(([label, list]) => (
            <section key={label}>
              <p className="bg-canvas/70 px-4 py-1.5 text-label font-semibold uppercase text-muted">{label} · {list.length}</p>
              <ul className="stagger divide-y divide-line">
                {list.slice(0, 60).map((e) => {
                  const d = describe(e);
                  return (
                    <li key={e.id} className="px-4 py-3">
                      <p className="flex items-center gap-2 font-medium"><Icon name={d.icon} size={16} className="text-primary" />{d.text}</p>
                      <Facts className="mt-2" cols={3} items={[["Time", clock(e.ts)],
                        ["Who", isMe(e) ? "You" : isAgent(e) ? (myAgents.has(e.actor) ? "Olive" : agentOf(e.actor)) : e.actor], ["About", about(e)]]} />
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>
        <div className="hidden overflow-x-auto sm:block">
          {groups.length > 0 && (
            <table className={cx(tableCls, "min-w-[720px]")}>
              <thead><tr><th className="w-20">Time</th><th>Who</th><th>What</th><th>About</th><th>Tier</th><th /></tr></thead>
              {groups.map(([label, list]) => (
                <tbody key={label} className="stagger-rows">
                  <tr className="!border-t-0"><td colSpan={6} className="bg-canvas/70 !py-1.5 text-label font-semibold uppercase text-muted">{label} · {list.length}</td></tr>
                  {list.map((e) => {
                    const d = describe(e);
                    const mineAgent = isAgent(e) && myAgents.has(e.actor);
                    return (
                      <Fragment key={e.id}>
                        <tr onClick={() => setOpen(open === e.id ? null : e.id)} className={cx("cursor-pointer transition-colors hover:bg-canvas", open === e.id && "bg-canvas")}>
                          <td className="text-muted tnum">{clock(e.ts)}</td>
                          <td>
                            <span className="flex items-center gap-2">
                              {mineAgent ? <Mascot size={24} still />
                                : isAgent(e) ? <Mascot size={24} still />
                                : e.actor_type === "system" ? <span className="grid h-6 w-6 place-items-center rounded-full bg-well text-muted"><Icon name="settings" size={14} /></span>
                                : <Avatar name={e.actor} size={24} />}
                              <span className="font-medium">{mineAgent ? "Olive" : isMe(e) ? "You" : isAgent(e) ? agentOf(e.actor) : e.actor}</span>
                            </span>
                          </td>
                          <td><span className="flex items-center gap-2"><Icon name={d.icon} size={16} className="text-primary" />{d.text}</span></td>
                          <td className="text-muted">{about(e)}</td>
                          <td>{e.tier ? <TierBadge tier={e.tier} short /> : <span className="text-faint">–</span>}</td>
                          <td className="text-right"><Icon name={open === e.id ? "expand_less" : "expand_more"} size={18} className="text-faint" /></td>
                        </tr>
                        {open === e.id && (
                          <tr className="bg-canvas">
                            <td colSpan={6} className="px-4 py-3 animate-rise">
                              <Facts cols={4} items={[
                                ["When", new Date(e.ts).toLocaleString()], ["Work type", e.role ? ROLE_LABEL[e.role] ?? e.role : "–"],
                                ["Done by", e.actor_type === "agent" ? "An agent" : e.actor_type === "system" ? "HEAL" : "A person"],
                                ["Reference", `#${e.id}`],
                                ...Object.entries(e.details ?? {}).filter(([, v]) => v != null && typeof v !== "object").slice(0, 8)
                                  .map(([k, v]) => [titleCase(k.replace(/_/g, " ")), String(v)] as [string, string]),
                              ]} />
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })}
                </tbody>
              ))}
            </table>
          )}
          {data && rows.length === 0 && <Empty icon="history" title="Nothing here yet">{q || who !== "all" ? "Try another filter." : "Your actions and your agent's runs will show up here."}</Empty>}
        </div>
      </Card>
    </>
  );
}
