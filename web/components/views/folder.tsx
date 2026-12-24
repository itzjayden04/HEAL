"use client";
// A patient's case folder: the visit is the folder, document types are branches, each item is a leaf.
import { useState } from "react";
import { ago } from "@/lib/format";
import { useHeal } from "@/lib/store";
import { useApi } from "@/lib/useApi";
import type { Folder, FolderLeaf, Note } from "@/lib/types";
import { NoteSheet } from "../notes";
import { Button, Card, cx, ErrorNote, Icon, IconTile, Skeleton, TierBadge } from "../ui";

const LEAF_COLOR: Record<string, string> = {
  done: "var(--c-green)", approved: "var(--c-green)", verified: "var(--c-green)", reported: "var(--c-green)", suggested: "var(--c-orange)",
  pending: "var(--c-orange)", waiting: "var(--c-blue)", in_progress: "var(--c-blue)", blocked: "var(--c-gray)", needs_input: "var(--c-purple)",
  rejected: "var(--c-red)", refused: "var(--c-red)", failed: "var(--c-red)", queued: "var(--c-gray)",
};

function LeafRow({ l, onNote }: { l: FolderLeaf; onNote: (id: number) => void }) {
  const { go } = useHeal();
  const click = l.kind === "approval" && l.ref ? () => go("approvals", l.ref!)
    : l.kind === "note" && l.ref ? () => onNote(Number(l.ref)) : undefined;
  const Tag = click ? "button" : "div";
  return (
    <li>
      <Tag onClick={click} className={cx("relative flex w-full gap-2.5 py-2 pr-2 pl-9 text-left", click && "hover:bg-ink/[0.03]")}>
        <span className="absolute top-0 bottom-0 left-[22px] w-px bg-line" />
        <span className="absolute top-[15px] left-[22px] h-px w-3 bg-line" />
        <span className="mt-[5px] h-2 w-2 shrink-0 rounded-full" style={{ background: l.flag ? "var(--c-red)" : LEAF_COLOR[l.status] ?? "var(--c-gray)" }} />
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5">
            <span className={cx("truncate text-body font-medium", l.flag && "text-critical")}>{l.title}</span>
            <span className="shrink-0 text-caption capitalize text-muted">{l.status.replace(/_/g, " ")}</span>
          </span>
          {l.detail && <span className="line-clamp-2 block text-caption text-muted">{l.detail}</span>}
          <span className="block text-caption text-faint">{[l.by, l.at && ago(l.at)].filter(Boolean).join(" · ")}</span>
        </span>
        {l.tier && <span className="mt-0.5"><TierBadge tier={l.tier} short /></span>}
      </Tag>
    </li>
  );
}

export function CaseFolder({ encounterId }: { encounterId: number }) {
  const { approvals, tasks } = useHeal();
  // The key held only the number of approvals and tasks, so signing one (which changes a status, not the
  // count) left the folder showing the old state. Statuses are in the key now.
  const stamp = `${approvals.map((a) => a.status[0]).join("")}-${tasks.map((t) => t.status[0]).join("")}`;
  const { data, error, reload } = useApi<Folder>(`/api/encounters/${encounterId}/folder?t=${stamp}`);
  const { data: notes, reload: reloadNotes } = useApi<Note[]>(`/api/encounters/${encounterId}/notes?t=${stamp}`);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [note, setNote] = useState<Note | null>(null);
  if (!data) return (
    <Card title="Case folder" icon="folder_open">
      {error
        ? <div className="space-y-3"><ErrorNote error={`The case folder did not load. ${error}`} /><Button icon="refresh" onClick={reload}>Try again</Button></div>
        : <Skeleton className="h-24" />}
    </Card>
  );
  const total = data.branches.reduce((n, b) => n + b.leaves.length, 0);
  return (
    <Card title="Case folder" info="Case folder" icon="folder_open" subtitle={`${data.root.mrn} · ${total} item${total === 1 ? "" : "s"}`} bodyClass="px-2 pb-3">
      <ul>
        {data.branches.map((b) => {
          const isOpen = open[b.key] ?? (b.leaves.length > 0 && b.leaves.length <= 4);
          return (
            <li key={b.key}>
              <button onClick={() => setOpen({ ...open, [b.key]: !isOpen })} disabled={!b.leaves.length}
                className="flex w-full items-center gap-2.5 rounded-xl px-2 py-1.5 text-left hover:bg-ink/[0.04] disabled:hover:bg-transparent">
                <IconTile icon={b.icon} size={26} className={cx(!b.leaves.length && "opacity-35")} />
                <span className={cx("flex-1 font-medium", !b.leaves.length && "text-faint")}>{b.label}</span>
                <span className="text-caption text-muted tnum">{b.leaves.length || ""}</span>
                {b.leaves.length > 0 && <Icon name="chevron_right" size={18} className={cx("text-faint transition-transform", isOpen && "rotate-90")} />}
              </button>
              {isOpen && <ul className="animate-rise">{b.leaves.map((l) => <LeafRow key={l.id} l={l} onNote={(id) => setNote(notes?.find((n) => n.id === id) ?? null)} />)}</ul>}
            </li>
          );
        })}
      </ul>
      <NoteSheet key={note?.id ?? "none"} note={note} onClose={() => setNote(null)} onSigned={() => { reload(); reloadNotes(); }} />
    </Card>
  );
}
