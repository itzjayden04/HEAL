"use client";
// Frames: the small forms Chat puts in the chat when it needs you to pick, fill in or confirm something.
// Answering is a tap, never retyping. Only the newest open frame takes answers; older ones show what was chosen.
import { useState } from "react";
import { useHeal } from "@/lib/store";
import { useApi } from "@/lib/useApi";
import type { ChatFrame, FrameField } from "@/lib/types";
import { encounterOptions, Picker } from "../picker";
import { Button, cx, Icon, inputCls } from "../ui";
import { CHANNEL, type Channel, type Directory, PRIORITY, type Priority } from "../views/inbox";

/** What the person answered, as the server takes it, plus a line for the chat. */
export interface FrameAnswer { text: string; answer: Record<string, unknown> }

const small = "rounded-full px-3 py-1.5 text-caption font-semibold";

/** `tier` is taken and ignored on purpose: a frame is a form a person fills in, and an internal tier code on it
 *  means nothing to the nurse reading it. The server still sends the field. */
function Shell({ title, icon = "edit_note", children }: { title: string; icon?: string; tier?: string; children: React.ReactNode }) {
  return (
    <div className="mt-2 rounded-2xl border border-primary/25 bg-surface p-3 animate-rise">
      <p className="mb-2 flex items-center gap-1.5 text-caption font-semibold text-ink">
        <Icon name={icon} size={16} className="text-primary" />{title}
      </p>
      {children}
    </div>
  );
}

function Actions({ submit, disabled, onSubmit, onCancel, busy }: { submit: string; disabled?: boolean; busy: boolean; onSubmit: () => void; onCancel: () => void }) {
  return (
    <div className="mt-3 flex items-center justify-end gap-2">
      <button onClick={onCancel} disabled={busy} className={cx(small, "text-muted hover:bg-well hover:text-ink")}>Cancel</button>
      <Button variant="primary" size="sm" icon="check" disabled={disabled || busy} onClick={onSubmit}>{submit}</Button>
    </div>
  );
}

function FieldInput({ f, value, onChange }: { f: FrameField; value: string; onChange: (v: string) => void }) {
  if (f.type === "choice" || f.type === "choice_text") {
    const known = (f.options ?? []).includes(value);
    return (
      <div className="space-y-1.5">
        <div className="flex flex-wrap gap-1.5">
          {(f.options ?? []).map((o) => (
            <button key={o} type="button" onClick={() => onChange(value === o ? "" : o)}
              className={cx("fx-toggle rounded-full border px-2.5 py-1 text-caption font-medium",
                value === o ? "border-primary bg-primary text-on-primary" : "border-line bg-canvas text-ink-2 hover:border-line-strong")}>{o}</button>
          ))}
        </div>
        {f.type === "choice_text" && (
          <input value={known ? "" : value} onChange={(e) => onChange(e.target.value)} placeholder="Or type it"
            className={cx(inputCls, "h-9 text-body")} />
        )}
      </div>
    );
  }
  if (f.type === "select") {
    return <Picker value={value} onChange={onChange} options={(f.options ?? []).map((o) => ({ value: o, label: o }))} placeholder="Choose…" />;
  }
  return (
    <div className="flex items-center gap-2">
      <input value={value} onChange={(e) => onChange(e.target.value)} inputMode={f.type === "number" ? "numeric" : undefined}
        type={f.type === "number" ? "number" : "text"} className={cx(inputCls, "h-9 text-body", f.type === "number" && "w-28")} />
      {f.unit && <span className="text-caption text-muted">{f.unit}</span>}
    </div>
  );
}

function MessageFrame({ frame, busy, onAnswer }: { frame: Extract<ChatFrame, { type: "message" }>; busy: boolean; onAnswer: (a: FrameAnswer) => void }) {
  const { data: dir } = useApi<Directory>("/api/messages/directory");
  const d = frame.draft;
  const [channel, setChannel] = useState<Channel>(d.channel as Channel);
  const [target, setTarget] = useState(d.target ?? "");
  const [priority, setPriority] = useState<Priority>((d.priority as Priority) ?? "normal");
  const [subject, setSubject] = useState(d.subject ?? "");
  const [body, setBody] = useState(d.body ?? "");
  const tgt = target || (channel === "department" ? dir?.my_department ?? "" : "");
  const options = !dir ? [] : channel === "department" ? dir.departments.map((x) => ({ value: x.key, label: x.label }))
    : channel === "personnel" ? dir.people.map((p) => ({ value: p.username, label: p.name, sub: p.role_label }))
    : channel === "group" ? dir.groups.map((g) => ({ value: String(g.id), label: g.name, sub: `${g.members.length} members` })) : [];
  const blocked = channel === "general" && !frame.can_broadcast;
  const ready = subject.trim() && body.trim() && (channel === "general" || tgt) && !blocked;
  const whereLabel = channel === "general" ? "everyone" : options.find((o) => o.value === tgt)?.label ?? "…";
  return (
    <Shell title={frame.title} icon="send">
      <div className="grid grid-cols-4 gap-1">
        {(Object.keys(CHANNEL) as Channel[]).map((c) => (
          <button key={c} disabled={c === "general" && !frame.can_broadcast} onClick={() => { setChannel(c); setTarget(""); }}
            title={c === "general" && !frame.can_broadcast ? "Only the administrator and team leads post to everyone" : CHANNEL[c].hint}
            className={cx("fx-toggle flex min-w-0 flex-col items-center gap-0.5 rounded-[10px] border px-1 py-1.5 text-caption font-semibold disabled:opacity-35",
              channel === c ? "border-primary bg-primary/12 text-ink" : "border-line bg-canvas text-ink-2")}>
            <Icon name={CHANNEL[c].icon} size={16} className={channel === c ? "text-primary" : "text-muted"} /><span className="w-full truncate text-center">{c === "department" ? "Dept." : CHANNEL[c].label}</span>
          </button>
        ))}
      </div>
      {blocked && <p className="mt-1.5 text-caption text-critical">Only the administrator and team leads post to everyone. Pick a department, person or group.</p>}
      {channel !== "general" && <div className="mt-2"><Picker value={tgt} onChange={setTarget} options={options} placeholder="Who to?" /></div>}
      <div className="mt-2 grid grid-cols-4 gap-1">
        {(Object.keys(PRIORITY) as Priority[]).map((k) => (
          <button key={k} onClick={() => setPriority(k)} style={priority === k ? { background: PRIORITY[k].color } : undefined}
            className={cx("fx-toggle flex items-center justify-center gap-1 rounded-[9px] border py-1.5 text-caption font-semibold",
              priority === k ? "border-transparent text-white" : "border-line bg-canvas text-ink-2")}>
            {priority !== k && <span className="h-1.5 w-1.5 rounded-full" style={{ background: PRIORITY[k].color }} />}{PRIORITY[k].label}
          </button>
        ))}
      </div>
      <input value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Subject" maxLength={200} className={cx(inputCls, "mt-2 h-9 text-body font-semibold")} />
      <textarea value={body} onChange={(e) => setBody(e.target.value)} rows={3} placeholder="Message" className={cx(inputCls, "mt-1.5 h-auto py-2 text-body")} />
      <Actions submit="Send" busy={busy} disabled={!ready}
        onCancel={() => onAnswer({ text: "Cancel", answer: { cancel: true } })}
        onSubmit={() => onAnswer({ text: `Send to ${whereLabel} (${PRIORITY[priority].label.toLowerCase()})`,
          answer: { confirm: true, patient_id: frame.patient_id ?? undefined,
            fields: { channel, target: channel === "general" ? null : tgt, priority, subject: subject.trim(), body: body.trim() } } })} />
    </Shell>
  );
}

/** One frame. `active` is false once it has been answered or a newer question came along. */
export function Frame({ frame, active, busy, onAnswer }: { frame: ChatFrame; active: boolean; busy: boolean; onAnswer: (a: FrameAnswer) => void }) {
  const h = useHeal();
  const [values, setValues] = useState<Record<string, string>>({});
  const [patient, setPatient] = useState("");

  if (frame.type === "actions") {
    return (
      <ul className="mt-2 space-y-1.5">
        {frame.options.map((o) => (
          <li key={o.tool ?? o.view ?? o.label}>
            <button onClick={() => (o.view ? h.go(o.view) : h.go("agent", o.tool ?? undefined))}
              className="fx-soft flex w-full items-center gap-2.5 rounded-2xl border border-line bg-canvas px-3 py-2 text-left hover:border-primary/40">
              <Icon name="assignment" size={17} className="text-primary" />
              <span className="min-w-0 flex-1"><span className="block truncate text-body font-semibold">{o.label}</span>
                {o.hint && <span className="block truncate text-caption text-muted">{o.hint}</span>}</span>
              <Icon name="chevron_right" size={16} className="text-faint" />
            </button>
          </li>
        ))}
      </ul>
    );
  }
  if (!active) {
    return <p className="mt-1.5 flex items-center gap-1 text-caption text-faint"><Icon name="task_alt" size={13} /> Answered</p>;
  }
  const cancel = () => onAnswer({ text: "Cancel", answer: { cancel: true } });

  if (frame.type === "message") return <MessageFrame frame={frame} busy={busy} onAnswer={onAnswer} />;

  if (frame.type === "confirm") {
    return (
      <Shell title={frame.title} icon="fact_check" tier={frame.tier}>
        {frame.facts.length > 0 && (
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-caption">
            {frame.facts.map(([k, v]) => <div key={k} className="contents"><dt className="text-muted">{k}</dt><dd className="font-medium">{v}</dd></div>)}
          </dl>
        )}
        <Actions submit={frame.submit} busy={busy} onCancel={cancel} onSubmit={() => onAnswer({ text: "Yes, go ahead", answer: { confirm: true } })} />
      </Shell>
    );
  }

  if (frame.type === "choose") {
    return (
      <Shell title={frame.title} icon="person_search">
        <div className="space-y-1">
          {frame.options.map((o) => (
            <button key={String(o.value)} disabled={busy} onClick={() => onAnswer({ text: o.label, answer: { [frame.field]: o.value } })}
              className="fx-soft flex w-full items-center justify-between rounded-xl bg-canvas px-3 py-2 text-left text-body hover:text-primary">
              <span className="font-semibold">{o.label}</span>{o.hint && <span className="font-mono text-caption text-faint">{o.hint}</span>}
            </button>
          ))}
        </div>
        <div className="mt-2 flex justify-end"><button onClick={cancel} className={cx(small, "text-muted hover:bg-well")}>Cancel</button></div>
      </Shell>
    );
  }

  if (frame.type === "patient") {
    const enc = h.encounters.find((e) => String(e.id) === patient);
    const p = h.patient(enc?.patient_id);
    return (
      <Shell title={frame.title} icon="person_search">
        <Picker value={patient} onChange={setPatient} options={encounterOptions(h)} placeholder="Choose a patient in hospital…" />
        <Actions submit="Use this patient" busy={busy} disabled={!enc} onCancel={cancel}
          onSubmit={() => enc && onAnswer({ text: p?.full_name ?? "This patient", answer: { patient_id: enc.patient_id } })} />
      </Shell>
    );
  }

  // fields
  const need = frame.fields.filter((f) => f.required);
  const ready = need.every((f) => (values[f.name] ?? "").toString().trim());
  return (
    <Shell title={frame.title}>
      <div className="space-y-2.5">
        {frame.fields.map((f) => (
          <div key={f.name}>
            <p className="mb-1 text-caption font-medium text-ink-2">{f.label}{!f.required && <span className="text-faint"> (optional)</span>}</p>
            <FieldInput f={f} value={values[f.name] ?? ""} onChange={(v) => setValues((s) => ({ ...s, [f.name]: v }))} />
          </div>
        ))}
      </div>
      <Actions submit={frame.submit} busy={busy} disabled={!ready} onCancel={cancel}
        onSubmit={() => onAnswer({ text: frame.fields.map((f) => values[f.name]).filter(Boolean).join(", "), answer: { fields: values } })} />
    </Shell>
  );
}
