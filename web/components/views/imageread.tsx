"use client";
// AI image read: drop chest or wrist X-rays (or a whole folder) and get findings per image, most urgent first.
// Real pre-trained models run on the HEAL server. The result is a pre-read, never a report: sending it files a
// suggestion the radiologist accepts or rejects.
import { useEffect, useMemo, useRef, useState } from "react";
import { post } from "@/lib/api";
import { useHeal } from "@/lib/store";
import { encounterOptions, Picker } from "../picker";
import { Sheet } from "../overlay";
import { Button, cx, Empty, ErrorNote, Field, Icon, Segmented } from "../ui";

type Kind = "chest" | "wrist";
interface Finding { label: string; confidence: number; level: "likely" | "possible"; urgency: string; rank: number; box?: [number, number, number, number] }
interface Read { name: string; findings?: Finding[]; urgency?: string; rank?: number; summary?: string; basis?: string; error?: string }
/** `kind` is the film type the read was done with, kept per image so a later change of the control
 *  cannot send an X-ray named as another kind of film. */
interface Item { file: File; url: string; read?: Read; kind?: Kind; sent?: number }

const MAX_FILES = 40;
const BATCH = 2;
const KIND_LABEL: Record<Kind, string> = { chest: "Chest X-ray", wrist: "Wrist X-ray (children)" };
const URGENCY_CLS: Record<string, string> = {
  urgent: "bg-critical-bg text-critical", soon: "bg-t2-bg text-t2", routine: "bg-t1-bg text-t1", none: "bg-ok-bg text-ok",
};

function b64(file: File): Promise<string> {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result));
    r.onerror = () => rej(new Error(`Could not read ${file.name}`));
    r.readAsDataURL(file);
  });
}

const isImage = (f: File) => /\.(png|jpe?g)$/i.test(f.name) || /^image\/(png|jpeg)$/.test(f.type);

export function ImageReadSheet({ title, blurb, kinds, agent, onClose }: {
  title: string; blurb: string; kinds: Kind[]; agent: string; onClose: () => void;
}) {
  const h = useHeal();
  const [kind, setKind] = useState<Kind>(kinds[0]);
  const [items, setItems] = useState<Item[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [encounter, setEncounter] = useState("");
  const [skipped, setSkipped] = useState(0);
  const files = useRef<HTMLInputElement>(null);
  const folder = useRef<HTMLInputElement>(null);

  // Free the image links when the sheet closes, and when a new set of files replaces the old one. Freeing
  // them on every change of `items` broke every preview as soon as a read came back.
  const urls = useRef<string[]>([]);
  useEffect(() => () => urls.current.forEach((u) => URL.revokeObjectURL(u)), []);

  function pick(list: FileList | null) {
    if (!list) return;
    const all = Array.from(list);
    const imgs = all.filter(isImage).slice(0, MAX_FILES);
    setSkipped(all.length - imgs.length);
    urls.current.forEach((u) => URL.revokeObjectURL(u));
    const next = imgs.map((file) => ({ file, url: URL.createObjectURL(file) }));
    urls.current = next.map((i) => i.url);
    setItems(next);
    setErr(null);
  }

  async function read() {
    setErr(null);
    const readKind = kind; // the film type this run was read as, whatever the control says afterwards
    const next: Item[] = items.map((i) => ({ ...i, read: undefined, kind: undefined, sent: undefined }));
    setItems(next);
    try {
      for (let i = 0; i < next.length; i += BATCH) {
        setBusy(`Reading ${Math.min(i + BATCH, next.length)} of ${next.length}…`);
        const chunk = next.slice(i, i + BATCH);
        const images = await Promise.all(chunk.map(async (it) => ({ name: it.file.name, data: await b64(it.file) })));
        const r = await post<{ results: Read[] }>("/api/imaging/read", { kind: readKind, images });
        r.results.forEach((res, j) => { next[i + j] = { ...next[i + j], read: res, kind: readKind }; });
        setItems([...next]);
      }
    } catch (e) { setErr((e as Error).message); } finally { setBusy(null); }
  }

  async function send(idx: number) {
    const it = items[idx];
    if (!it.read?.summary || !encounter) return;
    setBusy("Sending to the radiologist…"); setErr(null);
    try {
      const r = await post<{ result: { approval_id: number } }>(`/api/agents/${agent}/tools/radiology.ai_preread`, {
        // The kind the image was read as, never whatever the control holds now.
        args: { encounter_id: parseInt(encounter, 10), study: `${KIND_LABEL[it.kind ?? kind]}: ${it.file.name}`, findings: it.read.summary },
      });
      setItems(items.map((x, i) => (i === idx ? { ...x, sent: r.result.approval_id } : x)));
    } catch (e) { setErr((e as Error).message); } finally { setBusy(null); }
  }

  const sorted = useMemo(() => items.map((it, i) => ({ it, i }))
    .sort((a, b) => (a.it.read?.rank ?? 99) - (b.it.read?.rank ?? 99) || a.it.file.name.localeCompare(b.it.file.name)), [items]);
  const done = items.filter((i) => i.read).length;
  const flagged = items.filter((i) => i.read?.findings?.length).length;
  const basis = items.find((i) => i.read?.basis)?.read?.basis;

  return (
    <Sheet open onClose={onClose} width={680} title={title} subtitle={blurb}>
      <div className="space-y-4">
        <div className="space-y-3 rounded-card bg-surface p-4 shadow-card">
          {kinds.length > 1 && (
            <Field label="What kind of film">
              <Segmented<Kind> value={kind} onChange={(k) => { if (busy) return; setKind(k); setItems(items.map((i) => ({ ...i, read: undefined, kind: undefined, sent: undefined }))); }}
                options={kinds.map((k) => ({ id: k, label: KIND_LABEL[k] }))} />
            </Field>
          )}
          <div className="flex flex-wrap gap-2">
            <input ref={files} type="file" accept="image/png,image/jpeg" multiple hidden onChange={(e) => pick(e.target.files)} />
            {/* @ts-expect-error webkitdirectory is a non-standard attribute every major browser supports */}
            <input ref={folder} type="file" webkitdirectory="" multiple hidden onChange={(e) => pick(e.target.files)} />
            {/* Locked while a read is running: changing the films or the kind under it mislabels the result. */}
            <Button icon="add_photo_alternate" disabled={!!busy} onClick={() => files.current?.click()}>Choose images</Button>
            <Button icon="folder_open" disabled={!!busy} onClick={() => folder.current?.click()}>Choose a folder</Button>
            <span className="self-center text-caption text-faint">PNG or JPEG, up to {MAX_FILES}. Export DICOM to PNG first.</span>
          </div>
          {skipped > 0 && <p className="text-caption text-muted">{skipped} file{skipped > 1 ? "s" : ""} skipped (not PNG or JPEG, or over {MAX_FILES}).</p>}
          <Field label="Patient" hint="Needed only to send a pre-read for sign-off">
            <Picker value={encounter} onChange={setEncounter} options={encounterOptions(h)} placeholder="Choose a patient in hospital…"
              searchPlaceholder="Name, MRN, bed or complaint" empty="No patients in hospital right now." />
          </Field>
        </div>

        {err && <ErrorNote error={err} />}
        <Button variant="primary" icon="radiology" className="w-full" disabled={!items.length || !!busy} onClick={read}>
          {busy ?? (items.length ? `Read ${items.length} image${items.length > 1 ? "s" : ""}` : "Choose images to read")}
        </Button>

        {!items.length && <Empty icon="radiology" title="No images yet">Findings come back per image, most urgent first.</Empty>}
        {done > 0 && <p className="text-body text-muted">{flagged} of {done} with findings. Most urgent first.</p>}

        <ul className="space-y-2.5">
          {sorted.map(({ it, i }) => (
            <li key={`${it.file.name}-${i}`} className="flex gap-3 rounded-card bg-surface p-3 shadow-card">
              <div className="relative h-28 w-28 shrink-0 overflow-hidden rounded-[10px] bg-black">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={it.url} alt={it.file.name} className="h-full w-full object-fill" />
                {it.read?.findings?.filter((f) => f.box).map((f, k) => (
                  <span key={k} title={`${f.label} ${Math.round(f.confidence * 100)}%`}
                    className={cx("absolute border-2", f.rank <= 1 ? "border-red-500" : "border-amber-400")}
                    style={{ left: `${f.box![0] * 100}%`, top: `${f.box![1] * 100}%`, width: `${(f.box![2] - f.box![0]) * 100}%`, height: `${(f.box![3] - f.box![1]) * 100}%` }} />
                ))}
              </div>
              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="flex items-center gap-2">
                  <span className="min-w-0 flex-1 truncate font-medium">{it.file.name}</span>
                  {it.read?.urgency && !it.read.error && (
                    <span className={cx("rounded-full px-2 py-0.5 text-caption font-semibold", URGENCY_CLS[it.read.urgency])}>
                      {{ urgent: "Urgent", soon: "Look soon", routine: "Routine", none: "Nothing flagged" }[it.read.urgency] ?? it.read.urgency}
                    </span>
                  )}
                </div>
                {!it.read && <p className="text-body text-faint">Not read yet</p>}
                {it.read?.error && <p className="text-body text-critical">{it.read.error}</p>}
                {it.read?.findings && (
                  <div className="flex flex-wrap gap-1.5">
                    {it.read.findings.length === 0 && <span className="text-body text-muted">{it.read.summary}</span>}
                    {it.read.findings.map((f, k) => (
                      <span key={k} className={cx("rounded-full px-2 py-0.5 text-caption", f.level === "likely" ? "bg-ink/[0.07] font-medium" : "bg-well text-muted")}>
                        {f.label} · {Math.round(f.confidence * 100)}%
                      </span>
                    ))}
                  </div>
                )}
                {it.read?.findings && it.read.findings.length > 0 && (
                  it.sent
                    ? <p className="flex items-center gap-1.5 text-body text-t2"><Icon name="front_hand" size={15} fill />Sent to the radiologist to sign</p>
                    : <Button size="sm" icon="front_hand" disabled={!encounter || !!busy} onClick={() => send(i)}
                        title={encounter ? undefined : "Choose the patient first"}>Send to radiologist to sign</Button>
                )}
              </div>
            </li>
          ))}
        </ul>
        <p className="text-caption text-faint">
          {basis ?? (kind === "chest" ? "TorchXRayVision chest X-ray model" : "YOLOv7 model trained on children's wrist X-rays")}. A research model, not a
          certified medical device: it can miss findings and flag normal films. A radiologist reviews the images; nothing is filed until they sign.
          {kind === "chest" ? " For frontal (PA or AP) chest films." : " Trained on children's wrists; adult and other joints are outside what it has seen."}
        </p>
      </div>
    </Sheet>
  );
}
