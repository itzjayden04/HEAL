"use client";
// Log (view id "activity"): what happened around you, in plain words. Every role has it. Your own actions, your work type's,
// your agents' runs and your team's jobs (an administrator sees the whole hospital). The full, technical
// audit log stays with the administrator.
import { Fragment, useMemo, useState } from "react";
import { agentFace, clock, titleCase } from "@/lib/format";
import { ROLE_LABEL } from "@/lib/roles";
import { useHeal } from "@/lib/store";
import { useApi } from "@/lib/useApi";
import type { AuditEntry } from "@/lib/types";
import {
  Avatar, Card, cx, Empty, ErrorNote, Facts, Icon, IconTile, PageHeader, SearchInput, Segmented, Skeleton, tableCls,
} from "../ui";

const VERB: Record<string, [string, string]> = {
  "approval.approved": ["task_alt", "Signed a suggestion"], "approval.rejected": ["cancel", "Rejected a suggestion"],
  "approval.requested": ["front_hand", "Asked for a sign-off"], "patient.registered": ["person_add", "Registered a patient"],
  "vitals.recorded": ["monitor_heart", "Recorded vitals"], "note.signed": ["draw", "Signed a document"],
  "report.signed": ["radiology", "Signed a report"], "order.verified": ["medication", "Verified an order"],
  "task.in_progress": ["play_arrow", "Started a job"], "task.done": ["check_circle", "Finished a job"],
  "task.pending": ["undo", "Put a job back"], "task.created": ["add_task", "Added a task"], "task.edited": ["edit_note", "Updated a task"], "task.blocked": ["lock", "Job blocked"],
  "user.signed_in": ["login", "Signed in"], "user.work_type": ["swap_horiz", "Switched workspace"],
  "user.created": ["person_add", "Created a staff account"], "user.password_set": ["key", "Set a password"],
  "user.password_viewed": ["visibility", "Viewed a password"], "agent.enabled": ["play_circle", "Resumed an agent"],
  "shift.added": ["event_available", "Added a shift"], "shift.removed": ["event_busy", "Removed a shift"], "shift.need_set": ["groups", "Changed staff needed"],
  "shift.week_copied": ["content_copy", "Copied a week of shifts"], "appointment.made": ["calendar_add_on", "Made an appointment"], "appointment.changed": ["edit_calendar", "Changed an appointment"],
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

/** Signing in and switching workspace are not decisions. In an app about who signed for what, they are not
 *  what the page should open on, so they sit behind "All events" (the audit log still holds every one). */
const SESSION_EVENTS = new Set(["user.signed_in", "user.work_type"]);

export function ActivityLog() {
  const h = useHeal();
  const { data, error, loading } = useApi<AuditEntry[]>(`/api/activity?limit=300&t=${h.approvals.length}-${h.tasks.length}`);
  const [who, setWho] = useState<Who>("all");
  const [kind, setKind] = useState<"decisions" | "everything">("decisions");
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<number | null>(null);
  const myAgents = new Set(h.manifest?.manifest.agents ?? []);
  const all = data ?? [];
  // Who an agent is: the role it works for. The server names all 41 "Olive · <role>" and gives them one face.
  const faceOf = (name: string) => agentFace(name, h.agents.find((a) => a.name === name)?.display_name);
  const isMe = (e: AuditEntry) => e.actor === h.user.display_name;
  const isAgent = (e: AuditEntry) => e.actor_type === "agent";
  const decisions = all.filter((e) => !SESSION_EVENTS.has(e.action));
  const shown = kind === "decisions" ? decisions : all;
  const rows = shown.filter((e) => (who === "all" || (who === "me" ? isMe(e) : who === "agents" ? isAgent(e) : !isMe(e) && !isAgent(e)))
    && (!q || `${e.actor} ${describe(e).text} ${e.role ?? ""} ${e.entity ?? ""}`.toLowerCase().includes(q.toLowerCase())));
  const groups = useMemo(() => {
    const m = new Map<string, AuditEntry[]>();
    for (const e of rows) { const k = day(e.ts); m.set(k, [...(m.get(k) ?? []), e]); }
    return [...m.entries()];
  }, [rows]);

  return (
    <>
      <PageHeader eyebrow="Reference" title="Log" info="Log" help={h.role === "admin"
        ? "Everything that happened, in plain words. The audit log has the technical record."
        : "What you, your agent and your team did, newest first."} />
      {/* No figures row here: the counts repeated the filter buttons right below them, and nobody acts on
          "team events today". The log itself is what the page is for. */}
      <Card bodyClass="">
        <div className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-3">
          <Segmented value={kind} onChange={setKind} options={[
            { id: "decisions", label: "Decisions", count: decisions.length },
            { id: "everything", label: "All events", count: all.length },
          ]} />
          <Segmented value={who} onChange={setWho} options={[
            { id: "all", label: "Anyone" }, { id: "me", label: "Me" },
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
              <p className="bg-well px-4 py-1.5 text-label font-semibold uppercase text-muted">{label} · {list.length}</p>
              <ul className="stagger divide-y divide-line">
                {list.slice(0, 60).map((e) => {
                  const d = describe(e);
                  return (
                    <li key={e.id} className="px-4 py-3">
                      <p className="flex items-center gap-2 font-medium"><Icon name={d.icon} size={16} className="text-primary" />{d.text}</p>
                      <Facts className="mt-2" cols={3} items={[["Time", clock(e.ts)],
                        ["Who", isMe(e) ? "You" : isAgent(e) ? `${faceOf(e.actor).label} agent` : e.actor], ["About", about(e)]]} />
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
              {/* No "Tier" column: it was "–" on every row, and T1/T2 is governance vocabulary that belongs on
                  the administrator's audit log, not on the page that says what happened in plain words. */}
              <thead><tr><th className="w-20">Time</th><th>Who</th><th>What</th><th>About</th><th /></tr></thead>
              {groups.map(([label, list]) => (
                <tbody key={label} className="stagger-rows">
                  <tr className="!border-t-0"><td colSpan={5} className="bg-well !py-1.5 text-label font-semibold uppercase text-muted">{label} · {list.length}</td></tr>
                  {list.map((e) => {
                    const d = describe(e);
                    const face = isAgent(e) ? faceOf(e.actor) : null;
                    const mineAgent = isAgent(e) && myAgents.has(e.actor);
                    return (
                      <Fragment key={e.id}>
                        <tr onClick={() => setOpen(open === e.id ? null : e.id)} className={cx("cursor-pointer transition-colors hover:bg-well", open === e.id && "bg-well")}>
                          <td className="text-muted tnum">{clock(e.ts)}</td>
                          <td>
                            <span className="flex items-center gap-2">
                              {face ? <IconTile icon={face.icon} size={24} neutral />
                                : e.actor_type === "system" ? <span className="grid h-6 w-6 place-items-center rounded-full bg-well text-muted"><Icon name="settings" size={14} /></span>
                                : <Avatar name={e.actor} size={24} />}
                              <span className="font-medium">{face ? face.label : isMe(e) ? "You" : e.actor}</span>
                              {face && <span className="text-caption text-muted">{mineAgent ? "your agent" : "agent"}</span>}
                            </span>
                          </td>
                          {/* A real button, so the row opens with the keyboard too. The row click still works. */}
                          <td>
                            <button type="button" aria-expanded={open === e.id} onClick={(ev) => { ev.stopPropagation(); setOpen(open === e.id ? null : e.id); }}
                              className="flex items-center gap-2 rounded text-left hover:underline">
                              <Icon name={d.icon} size={16} className="text-primary" />{d.text}
                            </button>
                          </td>
                          <td className="text-muted">{about(e)}</td>
                          <td className="text-right"><Icon name={open === e.id ? "expand_less" : "expand_more"} size={18} className="text-faint" /></td>
                        </tr>
                        {open === e.id && (
                          <tr className="bg-well">
                            <td colSpan={5} className="px-4 py-3 animate-rise">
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
          {data && rows.length === 0 && (
            <Empty icon="history" title="Nothing here yet">
              {q || who !== "all" ? "Try another filter."
                : kind === "decisions" ? "Sign-ins are under All events."
                : "Your actions show up here."}
            </Empty>
          )}
        </div>
      </Card>
    </>
  );
}
