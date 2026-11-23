"use client";
// The bottom panel, like VS Code's: your team's jobs, documents waiting for your signature, agent activity,
// and Liaison when it is docked at the bottom. Resizable; Ctrl/Cmd+J shows or hides it.
import { useState } from "react";
import { patch } from "@/lib/api";
import { duration, minutesSince } from "@/lib/format";
import { clamp, type PanelTab, startDrag } from "@/lib/layout";
import { ROLE_LABEL } from "@/lib/roles";
import { useHeal } from "@/lib/store";
import { useApi } from "@/lib/useApi";
import type { Note, Task } from "@/lib/types";
import { NoteRow, NoteSheet } from "../notes";
import { Button, cx, Empty, Icon, Pill } from "../ui";
import { Activity, Chat } from "./LiaisonDrawer";

const PRIORITY_TONE = { stat: "critical", urgent: "warn", routine: "neutral" } as const;
const RANK = { stat: 0, urgent: 1, routine: 2 } as const;

export function teamJobs(tasks: Task[], department: string | undefined, role: string) {
  return tasks
    .filter((t) => t.status !== "done" && (t.department === department || t.assigned_role === role))
    .sort((a, b) => RANK[a.payload?.priority ?? "routine"] - RANK[b.payload?.priority ?? "routine"] || a.id - b.id);
}

export function JobList({ jobs, compact = false }: { jobs: Task[]; compact?: boolean }) {
  const { role, persona, reload, patient, encounters } = useHeal();
  const [busy, setBusy] = useState<number | null>(null);
  async function move(t: Task) {
    setBusy(t.id);
    try { await patch(`/api/tasks/${t.id}`, { status: t.status === "pending" ? "in_progress" : "done", changed_by: persona.name, role }); await reload(); }
    finally { setBusy(null); }
  }
  if (!jobs.length) return <Empty icon="inbox" title="No open jobs">Requests other teams send you land here.</Empty>;
  return (
    <ul className="divide-y divide-line">
      {jobs.map((t) => {
        const pr = t.payload?.priority ?? "routine";
        const enc = encounters.find((e) => e.id === t.encounter_id);
        const p = enc ? patient(enc.patient_id) : undefined;
        return (
          <li key={t.id} className={cx("flex items-center gap-3", compact ? "px-3 py-2" : "px-4 py-3")}>
            <Pill tone={PRIORITY_TONE[pr]}>{pr}</Pill>
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium">{t.title}</span>
              <span className="block truncate text-[12px] text-muted">
                {[t.payload?.requested_by && `from ${t.payload.requested_by}`, t.assigned_role && `for ${ROLE_LABEL[t.assigned_role]}`,
                  p?.full_name, t.created_at && `${duration(minutesSince(t.created_at))} waiting`].filter(Boolean).join(" · ")}
              </span>
            </span>
            {t.status === "blocked" ? <Pill icon="lock">Waiting on another job</Pill> : (
              <Button size="sm" variant={t.status === "pending" ? "secondary" : "primary"} disabled={busy === t.id} onClick={() => move(t)}>
                {t.status === "pending" ? "Start" : "Done"}
              </Button>
            )}
          </li>
        );
      })}
    </ul>
  );
}

export function DraftList({ compact = false }: { compact?: boolean }) {
  const { approvals, tasks } = useHeal();
  const { data, reload } = useApi<Note[]>(`/api/notes?status=draft&t=${approvals.length}-${tasks.length}`);
  const [open, setOpen] = useState<Note | null>(null);
  return (
    <>
      {data && !data.length && <Empty icon="draw" title="Nothing to sign">Documents your agent drafts for you wait here.</Empty>}
      <ul className={cx("divide-y divide-line", compact && "text-[13px]")}>
        {data?.map((n) => <li key={n.id}><NoteRow note={n} onOpen={() => setOpen(n)} /></li>)}
      </ul>
      <NoteSheet key={open?.id ?? "none"} note={open} onClose={() => setOpen(null)} onSigned={reload} />
    </>
  );
}

export function BottomPanel({ height, onResize }: { height: number; onResize: (h: number) => void }) {
  const { layout, setLayout, tasks, manifest, role } = useHeal();
  const jobs = teamJobs(tasks, manifest?.department, role);
  const tabs: { id: PanelTab; label: string; icon: string; count?: number }[] = [
    ...(layout.liaisonDock === "bottom" ? [{ id: "liaison" as const, label: "Liaison", icon: "hub" }] : []),
    { id: "jobs", label: "Team jobs", icon: "inbox", count: jobs.length },
    { id: "drafts", label: "To sign", icon: "draw" },
    { id: "activity", label: "Activity", icon: "timeline" },
  ];
  const tab = tabs.some((t) => t.id === layout.panelTab) ? layout.panelTab : "jobs";
  const [max, setMax] = useState(false);
  return (
    <section style={{ height: max ? "70vh" : height }} className="relative hidden shrink-0 flex-col border-t border-line/70 bg-surface md:flex">
      <div role="separator" aria-orientation="horizontal" aria-label="Resize panel"
        onPointerDown={(e) => startDrag(e, "y", height, true, (h) => onResize(clamp(h, 140, Math.round(window.innerHeight * 0.75))))}
        className="absolute inset-x-0 -top-[3px] z-10 h-1.5 cursor-row-resize hover:bg-primary/30" />
      <header className="flex h-9 shrink-0 items-center gap-1 border-b border-line/70 px-2">
        {tabs.map((t) => (
          <button key={t.id} onClick={() => setLayout({ panelTab: t.id })}
            className={cx("flex h-7 items-center gap-1.5 rounded-md px-2.5 text-[12px] font-semibold uppercase tracking-[0.04em]",
              tab === t.id ? "bg-well text-ink" : "text-muted hover:text-ink")}>
            <Icon name={t.icon} size={15} /> {t.label}
            {!!t.count && <span className="rounded-full bg-primary px-1.5 text-[10px] text-on-primary tnum">{t.count}</span>}
          </button>
        ))}
        <span className="flex-1" />
        <button aria-label={max ? "Restore panel size" : "Maximise panel"} onClick={() => setMax(!max)} className="grid h-7 w-7 place-items-center rounded-md text-muted hover:bg-well hover:text-ink">
          <Icon name={max ? "collapse_content" : "expand_content"} size={16} />
        </button>
        <button aria-label="Close panel" onClick={() => setLayout({ panel: false })} className="grid h-7 w-7 place-items-center rounded-md text-muted hover:bg-well hover:text-ink">
          <Icon name="close" size={16} />
        </button>
      </header>
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto scrollbar-thin">
        {tab === "liaison" && <Chat />}
        {tab === "jobs" && <JobList jobs={jobs} compact />}
        {tab === "drafts" && <DraftList compact />}
        {tab === "activity" && <Activity />}
      </div>
    </section>
  );
}
