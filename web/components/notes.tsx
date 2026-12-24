"use client";
// Documents an agent drafted. A person reads, edits if needed, and signs; after that the document is final.
import { useState } from "react";
import { post } from "@/lib/api";
import { ago } from "@/lib/format";
import { DEPARTMENT_LABEL } from "@/lib/roles";
import { useHeal } from "@/lib/store";
import type { Note } from "@/lib/types";
import { Sheet } from "./overlay";
import { Button, cx, ErrorNote, Icon, Pill } from "./ui";

export function NoteSheet({ note, onClose, onSigned }: { note: Note | null; onClose: () => void; onSigned?: (n: Note) => void }) {
  const { patient, encounters, reload, persona, role, manifest } = useHeal();
  const [body, setBody] = useState(note?.body ?? "");
  const [editing, setEditing] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!note) return null;
  const enc = encounters.find((e) => e.id === note.encounter_id);
  const p = enc ? patient(enc.patient_id) : undefined;
  const signed = note.status === "signed";
  // The server's rule (stay.can_sign_note): the person who asked for the draft, or the work type whose own agent
  // wrote it. An administrator never signs someone else's draft. A draft just made here has no asker on it yet.
  const myAgent = role === "admin" ? null : manifest?.manifest.agents?.[0] ?? null;
  const canSign = note.requested_by == null || note.requested_by === persona.name
    || (!!myAgent && myAgent === note.drafted_by_agent);

  async function sign() {
    setBusy(true); setErr(null);
    try {
      const n = await post<Note>(`/api/notes/${note!.id}/sign`, { body: body !== note!.body ? body : null });
      onSigned?.(n); await reload(); onClose();
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }

  return (
    <Sheet open onClose={onClose} width={600} title={note.title}
      subtitle={<>{note.department ? `${DEPARTMENT_LABEL[note.department]} · ` : ""}{p ? `${p.full_name} · ${p.mrn} · ` : ""}drafted {ago(note.created_at)}</>}>
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          {signed ? <Pill tone="ok" icon="verified">Signed by {note.signed_by}</Pill> : <Pill tone="warn" icon="edit_note">Draft: needs your signature</Pill>}
          {note.drafted_by_agent && <Pill icon="smart_toy">Drafted by Olive</Pill>}
        </div>
        {editing && !signed ? (
          <textarea value={body} onChange={(e) => setBody(e.target.value)} rows={18}
            className="w-full rounded-card bg-surface p-4 font-mono text-body leading-6 shadow-card" />
        ) : (
          <article className="whitespace-pre-wrap rounded-card bg-surface p-4 text-body leading-6 shadow-card">{body}</article>
        )}
        {!signed && canSign && (
          <p className="flex items-start gap-1.5 text-caption text-muted">
            <Icon name="info" size={15} className="mt-px" /> The agent only words what is in the record and what you told it. Check every line before you sign.
          </p>
        )}
        {!signed && !canSign && (
          <p className="flex items-start gap-1.5 text-caption text-muted">
            <Icon name="lock" size={15} className="mt-px" /> {note.requested_by ? `Only ${note.requested_by}, or their work type, can sign this draft.` : "Only the person who asked for this draft, or their work type, can sign it."}
          </p>
        )}
        {err && <ErrorNote error={err} />}
        {!signed && canSign && (
          <div className="flex gap-2">
            <Button icon={editing ? "visibility" : "edit"} onClick={() => setEditing(!editing)}>{editing ? "Preview" : "Edit"}</Button>
            <Button variant="primary" icon="draw" className="flex-1" disabled={busy || !body.trim()} onClick={sign}>
              {busy ? "Signing…" : "Sign"}
            </Button>
          </div>
        )}
      </div>
    </Sheet>
  );
}

export function NoteRow({ note, onOpen }: { note: Note; onOpen: () => void }) {
  return (
    <button onClick={onOpen} className="flex w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-ink/[0.03]">
      <span className={cx("grid h-8 w-8 shrink-0 place-items-center rounded-[9px]", note.status === "signed" ? "bg-ok-bg text-ok" : "bg-t2-bg text-t2")}>
        <Icon name={note.status === "signed" ? "task" : "edit_document"} size={18} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">{note.title}</span>
        <span className="block truncate text-caption text-muted">{note.body.replace(/\s+/g, " ").slice(0, 120)}</span>
      </span>
      <span className="shrink-0 text-caption text-faint">{ago(note.created_at)}</span>
    </button>
  );
}
