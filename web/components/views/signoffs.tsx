"use client";
// Sign-offs: everything an agent has drafted that waits for a person. The queue is on the left (find, filter, sort) and
// the one you are reading is on the right, with the patient, what happens after you sign, and what else waits for them.
// On a narrow page the row you press opens in place. Agents only suggest; each card signs one thing, never several.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { post } from "@/lib/api";
import { ago, clock, duration, minutesSince } from "@/lib/format";
import { DEPARTMENT_LABEL, ROLE_LABEL } from "@/lib/roles";
import { useHeal } from "@/lib/store";
import type { Approval, ManifestSummary, Note } from "@/lib/types";
import { useApi } from "@/lib/useApi";
import { ApprovalCard, describeApproval, VitalsGrid } from "../clinical";
import { AllergyValue, KidneyValue } from "../genes";
import { AllDone, useSettle } from "../motion";
import { NoteRow, NoteSheet } from "../notes";
import { useQueueKeys } from "../shell/focus";
import { draftInChat } from "../shell/LiaisonDrawer";
import { SkeletonRows } from "../skeleton";
import { Avatar, Button, Card, cx, Empty, ErrorNote, Figures, HueTile, Icon, Kbd, PageHeader, Pill, SearchInput, Tabs, TriagePill } from "../ui";

type Tab = "mine" | "others" | "documents" | "decided";
type Kind = "medicine" | "imaging" | "triage" | "bed" | "other";
type Sort = "unsafe" | "longest" | "newest" | "patient";

const KIND: Record<Kind, { label: string; icon: string; hue: string }> = {
  medicine: { label: "Medicines", icon: "medication", hue: "var(--h-mint)" },
  imaging: { label: "Imaging", icon: "radiology", hue: "var(--h-violet)" },
  triage: { label: "Triage", icon: "monitor_heart", hue: "var(--h-magenta)" },
  bed: { label: "Beds", icon: "bed", hue: "var(--h-blue)" },
  other: { label: "Documents and plans", icon: "clinical_notes", hue: "var(--h-indigo)" },
};
const kindOf = (a: Approval): Kind => a.action === "medication_order" ? "medicine"
  : ["imaging_order", "report_draft", "ai_preread"].includes(a.action) ? "imaging"
  : a.action === "triage_level" ? "triage" : a.action === "bed_assignment" ? "bed" : "other";
/** The server's own verdict: blocked when drafted, or blocked by the re-check just now. */
const isBlocked = (a: Approval) => Boolean(a.payload.contraindicated || a.safety?.blocked);
const isStale = (a: Approval) => !isBlocked(a) && Boolean(a.safety?.stale);
// The same limits as the card (components/clinical.tsx): amber after half an hour, red after two hours.
const LATE = 30, VERY_LATE = 120;
const today = (iso: string | null) => !!iso && new Date(iso).toDateString() === new Date().toDateString();

/** What follows a signature, from the server's own rules (api/app/routers/clinical.py _decide). A medicine has its own track. */
function nextSteps(a: Approval): [string, string][] | null {
  switch (a.action) {
    case "medication_order": return [["draw", "You sign the order"], ["fact_check", "A pharmacist checks it"], ["medication", "The nurse gives it"]];
    case "imaging_order": return [["draw", "You sign the request"], ["radiology", "Imaging gets it on their worklist"], ["lab_profile", "A radiologist signs the report"]];
    case "report_draft": return [["draw", "You sign the report"], ["lab_profile", "It is filed as the result of the study"]];
    case "triage_level": return [["draw", "You confirm the level"], ["dashboard", "The ED board shows it straight away"]];
    case "bed_assignment": return [["draw", "You confirm the bed"], ["bed", "The patient is moved on the bed board"], ["mop", "Any bed left behind goes for cleaning"]];
    default: return a.payload.kit && a.payload.text ? [["draw", "You sign the document"], ["folder_open", "It is filed in the case folder"]] : null;
  }
}

/** True when this element is wide enough for the list and the card side by side (the @4xl/page breakpoint). */
function useWide() {
  const ref = useRef<HTMLDivElement>(null);
  const [wide, setWide] = useState<boolean | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => setWide(el.offsetWidth >= 832);
    read();
    const o = new ResizeObserver(read);
    o.observe(el);
    return () => o.disconnect();
  }, []);
  return [ref, wide] as const;
}

export function Approvals() {
  const { approvals, role, param, pending, patient, user, tasks } = useHeal();
  const { data: drafts, error: draftsError, reload: reloadDrafts } = useApi<Note[]>(`/api/notes?status=draft&t=${approvals.length}-${tasks.length}`);
  const others = useMemo(() => approvals.filter((a) => a.status === "pending" && a.required_role !== role), [approvals, role]);
  const decided = useMemo(() => approvals.filter((a) => a.status !== "pending").sort((a, b) => +new Date(b.decided_at ?? b.created_at) - +new Date(a.decided_at ?? a.created_at)), [approvals]);
  const [tab, setTab] = useState<Tab>(() => (!pending.length && others.length && role === "admin" ? "others" : "mine"));
  const [q, setQ] = useState("");
  const [kind, setKind] = useState<Kind | "all">("all");
  const [only, setOnly] = useState<"blocked" | "late" | null>(null);
  const [outcome, setOutcome] = useState<"all" | "approved" | "rejected" | "me">("all");
  const [sort, setSort] = useState<Sort>("unsafe");
  const [note, setNote] = useState<Note | null>(null);
  const [box, wide] = useWide();

  const pool = tab === "mine" ? pending : tab === "others" ? others : tab === "decided" ? decided : [];
  const counts = useMemo(() => pool.reduce<Partial<Record<Kind, number>>>((m, a) => ({ ...m, [kindOf(a)]: (m[kindOf(a)] ?? 0) + 1 }), {}), [pool]);
  const words = q.trim().toLowerCase();
  const list = pool.filter((a) => {
    if (kind !== "all" && kindOf(a) !== kind) return false;
    if (tab === "decided" && outcome !== "all" && !(outcome === "me" ? a.decided_by === user.display_name : outcome === "approved" ? a.status === "approved" : a.status !== "approved")) return false;
    if (tab !== "decided" && only === "blocked" && !isBlocked(a)) return false;
    if (tab !== "decided" && only === "late" && minutesSince(a.created_at) < LATE) return false;
    if (!words) return true;
    const p = patient(a.patient_id);
    return `${describeApproval(a).title} ${p?.full_name ?? ""} ${p?.mrn ?? ""} ${a.decided_by ?? ""} ${ROLE_LABEL[a.required_role]}`.toLowerCase().includes(words);
  });
  if (tab !== "decided") {
    const age = (a: Approval) => +new Date(a.created_at);
    list.sort((a, b) => sort === "newest" ? age(b) - age(a)
      : sort === "patient" ? (patient(a.patient_id)?.full_name ?? "~").localeCompare(patient(b.patient_id)?.full_name ?? "~") || age(a) - age(b)
      : sort === "longest" ? age(a) - age(b) : Number(isBlocked(b)) - Number(isBlocked(a)) || age(a) - age(b));
  }

  // The selection is an item, not a position. A refresh can add, remove or reorder rows while someone is reading, and
  // the card in front of them must not turn into another patient's. Only when the item itself has left the list does
  // the one that took its place come up.
  const [chosen, setChosen] = useState<number | null>(null);
  const place = useRef(0);
  const [moved, setMoved] = useState(0); // bumped only when the person (or a decision) moves the selection
  const found = list.findIndex((a) => a.id === chosen);
  const at = found >= 0 ? found : chosen == null && !wide ? -1 : Math.min(place.current, list.length - 1);
  const selected = at >= 0 ? list[at] : undefined;
  useEffect(() => {
    if (!selected) return;
    place.current = at;
    if ((wide || chosen != null) && selected.id !== chosen) setChosen(selected.id);
  });

  const rows = useRef(new Map<number, HTMLElement | null>());
  const card = useRef<HTMLDivElement>(null);
  // The word on an item as it leaves is the record's own status, never the button that was pressed.
  const stamp = (id: string) => {
    const now = approvals.find((a) => String(a.id) === id)?.status;
    return now === "approved" ? { text: "Signed", icon: "check_circle", tone: "text-ok", ink: true }
      : now === "rejected" ? { text: "Rejected", icon: "block", tone: "text-critical" } : null;
  };
  const queue = useSettle<HTMLUListElement>(`${tab}-${kind}-${only}-${words}`, (id) => (wide ? null : stamp(id)));
  // The card that was signed is seen leaving, and nothing under it can be pressed until the next one has settled:
  // a second press meant for the first order must never land on the next patient's.
  const desk = useSettle<HTMLDivElement>("desk", (id) => (wide ? stamp(id) : null));

  // How far through this sitting they are.
  const [batch, setBatch] = useState<number[]>(() => pending.map((a) => a.id));
  const waitingIds = pending.map((a) => a.id).join(",");
  useEffect(() => { setBatch((b) => [...b, ...pending.filter((a) => !b.includes(a.id)).map((a) => a.id)]); }, [waitingIds]); // eslint-disable-line react-hooks/exhaustive-deps
  const done = batch.filter((id) => !pending.some((p) => p.id === id)).length;

  // Only a deliberate move scrolls or takes focus. The card takes focus, never a button inside it: the next key press
  // must not sign an order unread.
  useEffect(() => {
    if (!moved || !selected) return;
    rows.current.get(selected.id)?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    card.current?.focus({ preventScroll: true });
  }, [moved]); // eslint-disable-line react-hooks/exhaustive-deps
  const pick = (id: number | null) => { setChosen(id); setMoved((m) => m + 1); };
  const step = (n: number) => { const to = list[Math.max(0, Math.min(list.length - 1, at + n))]; if (to) pick(to.id); };

  /**
   * Enter shows the confirmation on the selected card. The strip belongs to the card (components/clinical.tsx) and only
   * a medicine has a first stage that opens it without signing. Every other card's button signs the moment it is
   * pressed, so there Enter only moves focus and waits for a deliberate press. Nothing here signs anything.
   */
  function press(label: RegExp, medicineOnly: boolean) {
    const el = card.current;
    if (!el || !selected) return;
    if (medicineOnly && selected.action !== "medication_order") { el.focus({ preventScroll: true }); return; }
    const hit = [...el.querySelectorAll<HTMLButtonElement>("button")].find((b) => label.test((b.textContent ?? "").trim()));
    if (hit) hit.click(); else el.focus({ preventScroll: true });
  }
  useQueueKeys(tab === "mine" && list.length > 0 && !note, (what) => {
    if (what === "next") step(1);
    else if (what === "prev") step(-1);
    else if (what === "open") press(/sign for this medicine$/i, true);
    else press(/^cancel$/i, false); // back out of the confirmation; it never signs
  });

  // A link to one item (#approvals/12): show it whatever was being filtered.
  const show = (a: Approval) => {
    setTab(a.status !== "pending" ? "decided" : a.required_role === role ? "mine" : "others");
    setKind("all"); setOnly(null); setOutcome("all"); setQ("");
    pick(a.id);
  };
  useEffect(() => {
    const a = param && approvals.find((x) => String(x.id) === param);
    if (a) show(a);
  }, [param]); // eslint-disable-line react-hooks/exhaustive-deps
  const turn = (t: Tab) => { setTab(t); setKind("all"); setOnly(null); setChosen(null); place.current = 0; };

  // The figures count the list they sit over: yours, or everyone else's while that tab is open.
  const theirs = tab === "others";
  const board = theirs ? others : pending;
  const waits = board.map((a) => minutesSince(a.created_at));
  const unsafe = board.filter(isBlocked).length;
  const late = waits.filter((m) => m >= LATE).length;
  const signedToday = decided.filter((a) => today(a.decided_at) && a.decided_by === user.display_name);
  const filtering = !!words || kind !== "all" || (tab === "decided" ? outcome !== "all" : !!only);
  const focusOn = (o: typeof only) => { const open = tab === "mine" || theirs; if (!open) setTab("mine"); setKind("all"); setQ(""); setChosen(null); place.current = 0; setOnly(open && only === o ? null : o); };

  const detail = selected && (
    <div ref={desk} className="relative">
      <div key={selected.id} data-settle={selected.id}>
        <div ref={card} tabIndex={-1} className="space-y-4 outline-none">
          <ApprovalCard a={selected} compact={tab === "decided"} onDone={() => setMoved((m) => m + 1)} />
          <Context a={selected} onShow={show} />
        </div>
      </div>
    </div>
  );

  return (
    <div ref={box}>
      <PageHeader eyebrow="Waiting for a signature" title="Sign-offs" info="Sign-off"
        help="Agents only suggest. Each suggestion waits here until the right clinician signs or rejects it."
        actions={wide && tab === "mine" && list.length > 1 && (
          <p className="flex items-center gap-1.5 text-caption text-muted"><Kbd className="ml-0">J</Kbd><Kbd className="ml-0">K</Kbd> next and previous <Kbd>Enter</Kbd> open the signature</p>
        )} />
      <Figures items={[
        { label: theirs ? "Waiting on others" : "To sign", value: board.length, icon: "draw", hue: "var(--h-violet)", hint: theirs ? "Other roles sign these" : done > 0 ? `${done} of ${batch.length} done` : drafts?.length ? `and ${drafts.length} document${drafts.length === 1 ? "" : "s"}` : pending.length ? "Only you can sign these" : "All clear", onClick: () => focusOn(null), active: (tab === "mine" || theirs) && !only },
        { label: "Blocked for safety", value: unsafe, icon: "gpp_bad", hue: "var(--h-slate)", tone: unsafe ? "critical" : undefined, hint: !unsafe ? "None" : theirs ? "Cannot be signed" : "Reject or change them", onClick: () => focusOn("blocked"), active: only === "blocked" },
        { label: "Waiting over 30 min", value: late, icon: "hourglass_top", hue: "var(--h-blue)", tone: waits.some((m) => m >= VERY_LATE) ? "critical" : late ? "warn" : undefined, hint: waits.length ? `Longest ${duration(Math.max(...waits))}` : "None", onClick: () => focusOn("late"), active: only === "late" },
        { label: "You decided today", value: signedToday.length, icon: "verified", hue: "var(--h-mint)", hint: signedToday.length ? `${signedToday.filter((a) => a.status === "approved").length} signed, ${signedToday.filter((a) => a.status !== "approved").length} rejected` : "None yet", onClick: () => { turn("decided"); setOutcome("me"); }, active: tab === "decided" && outcome === "me" },
      ]} />
      <Tabs className="mb-4" value={tab} onChange={turn} tabs={[
        { id: "mine", label: "For you", count: pending.length },
        { id: "documents", label: "Your documents", count: drafts?.length },
        { id: "others", label: "Waiting on others", count: others.length },
        { id: "decided", label: "Decided", count: decided.length },
      ]} />

      {tab === "documents" ? (
        <Card bodyClass="">
          {draftsError ? <div className="p-4"><ErrorNote error={draftsError} /></div> : !drafts ? <SkeletonRows n={4} />
            : !drafts.length ? <Empty icon="draw" title="No documents to sign">Notes and letters your agent drafts for you wait here.</Empty>
            : <ul className="stagger divide-y divide-line p-1.5">{drafts.map((n) => <li key={n.id}><NoteRow note={n} onOpen={() => setNote(n)} /></li>)}</ul>}
        </Card>
      ) : pool.length === 0 ? (
        <Card>
          <div className="flex flex-col items-center px-6 py-12 text-center">
            {tab === "mine" ? <AllDone /> : <HueTile icon={tab === "decided" ? "history" : "hourglass_top"} hue="var(--h-blue)" size={48} />}
            <h2 className="mt-4 text-title font-semibold">{tab === "mine" ? (done ? "That is all of them" : "Nothing waiting for you") : tab === "others" ? "Nobody else owes a signature" : "Nothing decided yet"}</h2>
            <p className="mt-1 max-w-sm text-muted">{tab === "mine" ? "New suggestions appear here by themselves." : tab === "others" ? "Suggestions for other roles show here while they wait." : "Everything signed or rejected is kept here."}</p>
          </div>
        </Card>
      ) : (
        <div className={cx("grid items-start gap-5", wide && "grid-golden-list")}>
          <section aria-label="Queue" className={cx("min-w-0 rounded-card bg-surface shadow-card", wide && "sticky top-0")}>
            <div className="space-y-2.5 border-b border-line p-3">
              <div className="flex gap-2">
                <SearchInput value={q} onChange={setQ} placeholder="Patient, medicine or person" className="min-w-0 flex-1" />
                {tab !== "decided" && (
                  <select aria-label="Sort by" value={sort} onChange={(e) => setSort(e.target.value as Sort)} className="h-9 coarse:h-11 w-[8.75rem] shrink-0 rounded-[10px] bg-well px-2 text-body font-medium text-ink">
                    <option value="unsafe">Unsafe first</option><option value="longest">Longest wait</option><option value="newest">Newest</option><option value="patient">Patient A to Z</option>
                  </select>
                )}
              </div>
              <div className={cx("flex gap-1.5", wide ? "flex-wrap" : "overflow-x-auto scrollbar-none")} role="group" aria-label="Filter">
                {tab === "decided" && ([["all", "All"], ["approved", "Signed"], ["rejected", "Rejected"], ["me", "By me"]] as const).map(([id, label]) => (
                  <Filter key={id} on={outcome === id} onClick={() => setOutcome(id)}>{label}</Filter>
                ))}
                {tab === "decided" && Object.keys(counts).length > 1 && <span aria-hidden className="my-1.5 w-px shrink-0 bg-line" />}
                {tab !== "decided" && <Filter on={kind === "all" && !only} onClick={() => { setKind("all"); setOnly(null); }}>All {pool.length}</Filter>}
                {tab !== "decided" && only && <Filter on onClick={() => setOnly(null)}>{only === "blocked" ? "Blocked" : "Over 30 min"} <Icon name="close" size={14} /></Filter>}
                {Object.keys(counts).length > 1 && (Object.keys(KIND) as Kind[]).filter((k) => counts[k]).map((k) => (
                  <Filter key={k} on={kind === k} onClick={() => setKind(kind === k ? "all" : k)}>
                    <span style={kind === k ? undefined : { color: KIND[k].hue }}><Icon name={KIND[k].icon} size={15} fill /></span>{KIND[k].label} {counts[k]}
                  </Filter>
                ))}
              </div>
              {tab === "mine" && batch.length > 1 && done > 0 && (
                <div role="status">
                  <div className="h-1.5 overflow-hidden rounded-full bg-well"><div className="h-full rounded-full bg-primary transition-[width] duration-500" style={{ width: `${(done / batch.length) * 100}%` }} /></div>
                  <p className="mt-1 text-caption text-muted">{done} of {batch.length} signed or rejected</p>
                </div>
              )}
            </div>
            {list.length === 0 ? (
              <Empty icon="search_off" title="Nothing matches" action={filtering && <Button size="sm" onClick={() => { setQ(""); setKind("all"); setOnly(null); setOutcome("all"); }}>Clear filters</Button>}>Try other words or another filter.</Empty>
            ) : (
              <ul key={tab} ref={queue} className={cx("stagger relative space-y-0.5 p-1.5", wide && "max-h-[calc(100dvh-13rem)] overflow-y-auto scrollbar-thin")}>
                {list.map((a) => {
                  const on = a.id === selected?.id;
                  return (
                    <li key={a.id} data-settle={a.id} ref={(el) => { rows.current.set(a.id, el); }} className="scroll-m-3">
                      <div>
                        <QueueRow a={a} on={on} wide={!!wide} decided={tab === "decided"} onClick={() => pick(on && !wide ? null : a.id)} />
                        {on && wide === false && <div className="fold"><div className="px-1 pt-1.5 pb-3">{detail}</div></div>}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
          {wide && detail}
        </div>
      )}
      <NoteSheet key={note?.id ?? "none"} note={note} onClose={() => setNote(null)} onSigned={() => { reloadDrafts(); }} />
    </div>
  );
}

function Filter({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" aria-pressed={on} onClick={onClick} className={cx("fx-toggle flex min-h-7 coarse:min-h-11 shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-3 text-caption font-semibold",
      on ? "bg-primary text-on-primary" : "bg-well text-ink-2 hover:text-ink")}>{children}</button>
  );
}

/** One line of the queue: what, for whom, how long, and the one thing that would change your mind. */
function QueueRow({ a, on, wide, decided, onClick }: { a: Approval; on: boolean; wide: boolean; decided: boolean; onClick: () => void }) {
  const { patient, encounters, bed, role } = useHeal();
  const d = describeApproval(a), k = KIND[kindOf(a)], p = patient(a.patient_id);
  const enc = encounters.find((e) => e.id === a.encounter_id);
  const where = decided ? a.decided_by : a.required_role !== role ? ROLE_LABEL[a.required_role] : bed(enc?.bed_id)?.label;
  const waited = minutesSince(a.created_at);
  const blocked = !decided && isBlocked(a);
  const tone = waited >= VERY_LATE ? "var(--c-critical)" : waited >= LATE ? "var(--c-t2-edge)" : "var(--h-teal)";
  return (
    <button type="button" onClick={onClick} aria-current={wide && on ? "true" : undefined} aria-expanded={wide ? undefined : on}
      className={cx("relative flex w-full items-center gap-3 rounded-[14px] px-2.5 py-2.5 text-left transition-colors", on ? "bg-primary-soft" : "hover:bg-well")}>
      {blocked ? <span className="grid h-10 w-10 shrink-0 place-items-center rounded-[12px] bg-critical-bg text-critical"><Icon name="block" size={23} /></span>
        : <HueTile icon={d.icon} hue={k.hue} size={40} active={on} />}
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline gap-2">
          <span className={cx("min-w-0 flex-1 truncate text-body font-semibold", blocked && "text-critical")}>{d.title}</span>
          <span className="shrink-0 text-caption text-muted tnum" style={!decided && waited >= LATE ? { color: waited >= VERY_LATE ? "var(--c-critical)" : "var(--c-t2)", fontWeight: 600 } : undefined}>
            {decided ? (a.decided_at ? ago(a.decided_at) : "") : waited < 1 ? "now" : duration(waited)}
          </span>
        </span>
        <span className="mt-0.5 flex items-center gap-1.5 text-caption text-muted">
          {enc?.triage_level ? <TriagePill level={enc.triage_level} /> : null}
          <span className="min-w-0 flex-1 truncate">{p?.full_name ?? "Unknown patient"}{where ? ` · ${where}` : ""}</span>
          {decided ? <Pill tone={a.status === "approved" ? "ok" : "critical"}>{a.status === "approved" ? "Signed" : "Rejected"}</Pill>
            : blocked ? <Pill tone="critical">Unsafe</Pill> : isStale(a) ? <Pill tone="warn">Out of date</Pill> : null}
        </span>
        {!decided && (
          <span aria-hidden className="mt-1.5 block h-1 overflow-hidden rounded-full bg-line">
            <span className="wait-bar block h-full rounded-full" style={{ width: `${Math.max(4, Math.min(100, (waited / VERY_LATE) * 100))}%`, background: tone }} />
          </span>
        )}
      </span>
      {!wide && <Icon name="expand_more" size={20} className={cx("shrink-0 text-faint transition-transform duration-300", on && "rotate-180")} />}
    </button>
  );
}

/** Around the card: who the patient is right now, what the signature sets off, and what else waits for them. */
function Context({ a, onShow }: { a: Approval; onShow: (a: Approval) => void }) {
  const { patient, encounters, approvals, bed, go, role, liaisonOpen, toggleLiaison } = useHeal();
  const p = patient(a.patient_id);
  const enc = encounters.find((e) => e.id === a.encounter_id) ?? encounters.find((e) => e.patient_id === a.patient_id);
  const b = bed(enc?.bed_id);
  const steps = a.status === "pending" && !isBlocked(a) && !isStale(a) ? nextSteps(a) : null;
  const more = approvals.filter((x) => x.id !== a.id && x.patient_id != null && x.patient_id === a.patient_id)
    .sort((x, y) => Number(y.status === "pending") - Number(x.status === "pending") || +new Date(y.created_at) - +new Date(x.created_at)).slice(0, 5);
  const vitals = enc?.vitals && Object.keys(enc.vitals).length > 0 ? enc.vitals : null;
  const ask = () => {
    draftInChat(`About “${describeApproval(a).title}” for ${p?.full_name ?? "this patient"}: `);
    if (!liaisonOpen) toggleLiaison();
  };
  return (
    <>
      {p && (
        <Card>
          <div className="flex flex-wrap items-center gap-3">
            <Avatar name={p.full_name} size={42} />
            <div className="min-w-0 flex-1">
              <h2 className="truncate text-title font-semibold">{p.full_name}</h2>
              <p className="truncate text-caption text-muted">{[enc ? DEPARTMENT_LABEL[enc.department] ?? enc.department : null, b ? `Bed ${b.label}` : null, enc ? `arrived ${clock(enc.arrived_at)}, ${ago(enc.arrived_at)}` : null].filter(Boolean).join(" · ") || p.mrn}</p>
            </div>
            {enc?.triage_level ? <TriagePill level={enc.triage_level} withLabel /> : null}
            <Button size="sm" icon="person" onClick={() => go("patient", p.id)}>Open record</Button>
          </div>
          {enc?.chief_complaint && <p className="mt-3 text-body"><span className="text-muted">Came in with </span>{enc.chief_complaint}</p>}
          {a.action !== "medication_order" && (
            <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-caption"><AllergyValue p={p} /><KidneyValue p={p} /><span><span className="text-muted">Weight </span>{p.weight_kg == null ? "not recorded" : `${p.weight_kg} kg`}</span></div>
          )}
          {vitals && <div className="mt-3"><VitalsGrid vitals={vitals} /></div>}
        </Card>
      )}
      {(steps || a.required_role !== role || more.length > 0) && (
        <div className="grid items-start gap-4 @5xl/page:grid-cols-2">
          {steps && (
            <Card title={a.required_role === role ? "When you sign" : "When it is signed"}>
              <ol className="stagger">
                {steps.map(([icon, text], i) => (
                  <li key={text} className="relative flex items-center gap-3 pb-3 last:pb-0">
                    {i < steps.length - 1 && <span aria-hidden className="absolute top-8 bottom-0 left-[15px] w-0.5 rounded-full bg-line" />}
                    <HueTile icon={icon} hue={i === 0 ? "var(--h-violet)" : "var(--h-teal)"} size={32} active={i === 0} />
                    <span className="text-body">{a.required_role === role ? text : text.replace(/^You (sign|confirm)/, (_, v) => `${ROLE_LABEL[a.required_role]} ${v}s`)}</span>
                  </li>
                ))}
              </ol>
            </Card>
          )}
          {a.status === "pending" && a.required_role !== role && <Remind a={a} />}
          {more.length > 0 && (
            <Card title="Also for this patient" bodyClass="px-2 pb-2">
              <ul>
                {more.map((x) => {
                  const d = describeApproval(x);
                  return (
                    <li key={x.id}><button type="button" onClick={() => onShow(x)} className="flex w-full items-center gap-2.5 rounded-[12px] px-2 py-2 text-left hover:bg-well">
                      <HueTile icon={d.icon} hue={KIND[kindOf(x)].hue} size={28} />
                      <span className="min-w-0 flex-1 truncate font-medium">{d.title}</span>
                      <Pill tone={x.status === "pending" ? (isBlocked(x) ? "critical" : "warn") : x.status === "approved" ? "ok" : "neutral"}>{x.status === "pending" ? (isBlocked(x) ? "Unsafe" : "Waiting") : x.status === "approved" ? "Signed" : "Rejected"}</Pill>
                    </button></li>
                  );
                })}
              </ul>
            </Card>
          )}
        </div>
      )}
      <button type="button" onClick={ask} className="fx-soft flex min-h-9 items-center gap-1.5 rounded-full px-3 text-body font-semibold text-primary hover:bg-primary-soft">
        <Icon name="forum" size={17} /> Ask Chat about this
      </button>
    </>
  );
}

/** A message to the team that has to sign, with the order attached. Sent only when pressed. */
function Remind({ a }: { a: Approval }) {
  const { patient } = useHeal();
  const { data: roles } = useApi<ManifestSummary[]>("/api/manifests");
  const [state, setState] = useState<"idle" | "busy" | "sent">("idle");
  const [err, setErr] = useState<string | null>(null);
  const dept = roles?.find((r) => r.role === a.required_role)?.department;
  async function send() {
    setState("busy"); setErr(null);
    const title = describeApproval(a).title, who = patient(a.patient_id)?.full_name ?? "a patient";
    try {
      await post("/api/messages?chat=1", { channel: "department", target: dept, subject: `Waiting for a signature: ${title}`.slice(0, 190),
        body: `${title} for ${who} has waited ${duration(minutesSince(a.created_at))} for a ${ROLE_LABEL[a.required_role]} to sign or reject it.`,
        priority: "normal", patient_id: a.patient_id, card: { kind: "order", id: a.id } });
      setState("sent");
    } catch (e) { setErr((e as Error).message); setState("idle"); }
  }
  return (
    <Card title={`Waiting for ${ROLE_LABEL[a.required_role]}`}>
      <p className="mb-3 text-body text-muted">Only that role can sign it. You can send their team a message with this attached.</p>
      {err && <div className="mb-3"><ErrorNote error={err} /></div>}
      <Button icon={state === "sent" ? "check" : "notifications_active"} disabled={!dept || state !== "idle"} onClick={send}>{state === "sent" ? "Reminder sent" : state === "busy" ? "Sending…" : "Remind them"}</Button>
    </Card>
  );
}
