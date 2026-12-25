"use client";
// The jobs panel: your team's jobs, documents waiting for your signature, and agent activity. It sits in any
// slot (lib/layout.ts) and can be resized. Opened from the account menu, with Ctrl/Cmd+J, or on a phone from "Team
// jobs and documents to sign" in the More sheet.
import { useState } from "react";
import { patch } from "@/lib/api";
import { duration, minutesSince } from "@/lib/format";
import { clamp, golden, type PanelTab, type Slot, snapGolden, startDrag } from "@/lib/layout";
import { ROLE_LABEL } from "@/lib/roles";
import { useHeal } from "@/lib/store";
import { useApi } from "@/lib/useApi";
import type { Note, Task } from "@/lib/types";
import { NoteRow, NoteSheet } from "../notes";
import { SkeletonRows } from "../skeleton";
import { Button, cx, Empty, ErrorNote, Facts, Icon, Pill, tableCls } from "../ui";
import { Activity } from "./LiaisonDrawer";

const PRIORITY_TONE = { stat: "critical", urgent: "warn", routine: "neutral" } as const;
// Words, not the stored codes: a job card said "stat" and "urgent" in lower case to a porter.
const PRIORITY_LABEL = { stat: "Immediately", urgent: "Urgent", routine: "Routine" } as const;
const RANK = { stat: 0, urgent: 1, routine: 2 } as const;

export function teamJobs(tasks: Task[], department: string | undefined, role: string) {
  return tasks
    .filter((t) => t.status !== "done" && (t.department === department || t.assigned_role === role))
    .sort((a, b) => RANK[a.payload?.priority ?? "routine"] - RANK[b.payload?.priority ?? "routine"] || a.id - b.id);
}

/** Why a job is held. "pharmacy check" is the one that matters: a dose waits for a pharmacist to verify it. */
const heldBecause = (t: Task) =>
  t.payload?.because === "pharmacy check" ? "Pharmacy has not checked this order yet." : "Waiting on another job";

export function JobList({ jobs, compact = false }: { jobs: Task[]; compact?: boolean }) {
  const { role, persona, reload, patient, encounters } = useHeal();
  const [busy, setBusy] = useState<number | null>(null);
  const [failed, setFailed] = useState<{ id: number; message: string } | null>(null);
  // The panel lists the whole department's jobs, but only the team it is for, the person who asked for it and
  // an administrator may move it. The API refuses the rest, so do not offer a button that cannot work.
  const canMove = (t: Task) => role === "admin" || t.assigned_role === role || t.payload?.requested_by === persona.name;
  async function move(t: Task) {
    setBusy(t.id); setFailed(null);
    try { await patch(`/api/tasks/${t.id}`, { status: t.status === "pending" ? "in_progress" : "done", changed_by: persona.name, role }); await reload(); }
    catch (e) { setFailed({ id: t.id, message: (e as Error).message }); }
    finally { setBusy(null); }
  }
  if (!jobs.length) return <Empty icon="inbox" title="No open jobs">Requests other teams send you land here.</Empty>;
  const rows = jobs.map((t) => {
    const enc = encounters.find((e) => e.id === t.encounter_id);
    return { t, pr: t.payload?.priority ?? "routine", p: enc ? patient(enc.patient_id) : undefined,
      waited: t.created_at ? duration(minutesSince(t.created_at)) : "–" };
  });
  // The failure stays on the row until the next attempt. A toast is gone in five seconds, and "Done" that
  // did not happen is exactly the thing a person must not walk away believing.
  const action = (t: Task) => (
    <>
      {t.status === "blocked" ? <Pill icon="lock">{heldBecause(t)}</Pill>
        : !canMove(t) ? <span className="text-caption text-muted">{t.assigned_role ? `For ${ROLE_LABEL[t.assigned_role] ?? t.assigned_role}` : "Another team's job"}</span>
        : (
          <Button size="sm" variant={t.status === "pending" ? "secondary" : "primary"} icon={t.status === "pending" ? "play_arrow" : "check"} disabled={busy === t.id} onClick={() => move(t)}>
            {t.status === "pending" ? "Start" : "Done"}
          </Button>
        )}
      {failed?.id === t.id && <p role="alert" className="mt-1 text-right text-caption text-critical">{failed.message}</p>}
    </>
  );
  // A table when there is room, labelled cards when the panel is narrow (a side column or a phone).
  return (
    <div className="@container">
      <table className={cx(tableCls, "hidden @2xl:table", compact && "[&_td]:py-2")}>
        <thead><tr><th>Priority</th><th>Job</th><th>Patient</th><th>From</th><th>For</th><th>Waiting</th><th /></tr></thead>
        <tbody className="stagger-rows">
          {rows.map(({ t, pr, p, waited }) => (
            <tr key={t.id} className="transition-colors hover:bg-well">
              <td><Pill tone={PRIORITY_TONE[pr]}>{PRIORITY_LABEL[pr]}</Pill></td>
              <td className="max-w-[320px] truncate font-medium">{t.title}</td>
              <td className="whitespace-nowrap text-ink-2">{p?.full_name ?? "–"}</td>
              <td className="text-muted">{t.payload?.requested_by ?? "–"}</td>
              <td className="whitespace-nowrap text-muted">{t.assigned_role ? ROLE_LABEL[t.assigned_role] ?? t.assigned_role : "–"}</td>
              <td className="text-muted tnum">{waited}</td>
              <td className="text-right">{action(t)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <ul className="stagger space-y-2 p-3 @2xl:hidden">
        {rows.map(({ t, pr, p, waited }) => (
          <li key={t.id} className="rounded-2xl border border-line bg-surface p-3">
            <div className="flex items-start gap-2">
              <Pill tone={PRIORITY_TONE[pr]}>{PRIORITY_LABEL[pr]}</Pill>
              <p className="min-w-0 flex-1 font-medium leading-5">{t.title}</p>
            </div>
            <Facts className="mt-2.5" cols={2} items={[["Patient", p?.full_name ?? "–"], ["Waiting", waited],
              ["From", t.payload?.requested_by ?? "–"], ["For", t.assigned_role ? ROLE_LABEL[t.assigned_role] ?? t.assigned_role : "–"]]} />
            <div className="mt-2.5 flex justify-end">{action(t)}</div>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function DraftList({ compact = false }: { compact?: boolean }) {
  const { approvals, tasks } = useHeal();
  const { data, error, reload } = useApi<Note[]>(`/api/notes?status=draft&t=${approvals.length}-${tasks.length}`);
  const [open, setOpen] = useState<Note | null>(null);
  return (
    <>
      {!data && !error && <SkeletonRows n={3} />}
      {!data && error && <div className="p-3"><ErrorNote error={error} /></div>}
      {data && !data.length && <Empty icon="draw" title="Nothing to sign">Documents your agent drafts for you wait here.</Empty>}
      <ul className={cx("divide-y divide-line", compact && "text-body")}>
        {data?.map((n) => <li key={n.id}><NoteRow note={n} onOpen={() => setOpen(n)} /></li>)}
      </ul>
      <NoteSheet key={open?.id ?? "none"} note={open} onClose={() => setOpen(null)} onSigned={reload} />
    </>
  );
}

/** Team jobs, documents to sign and the activity feed. Sits in whichever slot lib/layout.ts puts it in: as a
 *  bottom panel (resizable height) or as a side column (resizable width). */
export function WorkPanel({ placement, floating = false }: { placement: Slot; floating?: boolean }) {
  const { layout, setLayout, tasks, manifest, role, togglePanel } = useHeal();
  const jobs = teamJobs(tasks, manifest?.department, role);
  const tabs: { id: PanelTab; label: string; icon: string; count?: number }[] = [
    { id: "jobs", label: "Team jobs", icon: "inbox", count: jobs.length },
    { id: "drafts", label: "To sign", icon: "draw" },
    { id: "activity", label: "Activity", icon: "timeline" },
  ];
  const tab = tabs.some((t) => t.id === layout.panelTab) ? layout.panelTab : "jobs";
  const [max, setMax] = useState(false);
  const bottom = placement === "bottom" && !floating;
  const size = floating ? undefined : bottom ? { height: max ? "70vh" : layout.panelHeight } : { width: layout.workWidth };
  return (
    <section style={size} className={cx("relative shrink-0 flex-col bg-surface",
      floating ? "flex min-h-0 flex-1" : "hidden md:flex",
      floating ? "" : bottom ? "border-t border-line/70 slide-from-bottom" : placement === "left" ? "border-r border-line/70 slide-from-left" : "border-l border-line/70 slide-from-right")}>
      {floating ? null : bottom ? (
        <div role="separator" aria-orientation="horizontal" aria-label="Resize panel"
          onPointerDown={(e) => startDrag(e, "y", layout.panelHeight, true, (h) => setLayout({ panelHeight: snapGolden("height", clamp(h, 140, Math.round(window.innerHeight * 0.75))) }))}
          onDoubleClick={() => setLayout({ panelHeight: golden("height") })} title="Drag to resize. Double-click for the golden size."
          className="absolute inset-x-0 -top-[3px] z-10 h-1.5 cursor-row-resize transition-colors hover:bg-primary/30" />
      ) : (
        <div role="separator" aria-orientation="vertical" aria-label="Resize panel"
          onPointerDown={(e) => startDrag(e, "x", layout.workWidth, placement === "right", (w) => setLayout({ workWidth: snapGolden("work", clamp(w, 280, 560)) }))}
          onDoubleClick={() => setLayout({ workWidth: golden("work") })} title="Drag to resize. Double-click for the golden size."
          className={cx("absolute inset-y-0 z-10 w-1.5 cursor-col-resize transition-colors hover:bg-primary/30", placement === "right" ? "-left-[3px]" : "-right-[3px]")} />
      )}
      <header className={cx("flex shrink-0 items-center gap-1 border-b border-line/70 px-2", bottom ? "h-9" : "h-14", floating && "pr-3")}>
        {tabs.map((t) => (
          <button key={t.id} onClick={() => setLayout({ panelTab: t.id })} aria-selected={tab === t.id} role="tab" title={t.label}
            className={cx("fx-toggle flex h-7 items-center gap-1.5 rounded-md px-2.5 text-caption font-semibold uppercase tracking-[0.04em]",
              tab === t.id ? "bg-well text-ink" : "text-muted hover:text-ink")}>
            <Icon name={t.icon} size={15} /> <span className={cx(!bottom && !floating && tab !== t.id && "sr-only")}>{t.label}</span>
            {!!t.count && <span className="rounded-full bg-primary px-1.5 text-caption text-on-primary tnum">{t.count}</span>}
          </button>
        ))}
        <span className="flex-1" />
        {bottom && (
          <button aria-label={max ? "Restore panel size" : "Maximise panel"} onClick={() => setMax(!max)} className="fx-icon grid h-7 w-7 place-items-center rounded-md text-muted hover:bg-well hover:text-ink">
            <Icon name={max ? "collapse_content" : "expand_content"} size={16} />
          </button>
        )}
        <button aria-label="Close jobs panel" title="Close" onClick={() => togglePanel("work")} className={cx("fx-icon grid place-items-center text-muted hover:bg-well hover:text-ink", floating ? "h-9 w-9 rounded-full" : "h-7 w-7 rounded-md")}>
          <Icon name="close" size={16} />
        </button>
      </header>
      <div key={tab} className="flex min-h-0 flex-1 flex-col overflow-y-auto scrollbar-thin animate-rise">
        {tab === "jobs" && <JobList jobs={jobs} compact />}
        {tab === "drafts" && <DraftList compact />}
        {tab === "activity" && <Activity />}
      </div>
    </section>
  );
}
