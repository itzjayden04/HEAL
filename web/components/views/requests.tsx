"use client";
// Activity (view id "requests"): everything this person asked Chat to do, organised and live. Each status is read
// from what the request made (an approval, task, note or message), so it moves when someone signs, finishes or
// replies anywhere in HEAL. The Chat panel's Activity tab is the quick list; this page is the full one: sort it by
// day, patient or kind, filter by where it stands, open a row for its progress, and act on it from there.
// The Log (view id "activity") is the other record: what happened, rather than what you asked for.
import { useEffect, useMemo, useState } from "react";
import { ago, clock, titleCase } from "@/lib/format";
import { useHeal } from "@/lib/store";
import { toast } from "@/lib/toast";
import { useApi } from "@/lib/useApi";
import type { LiaisonActivityItem } from "@/lib/types";
import { Mascot } from "../buddy";
import { draftInChat, liveStatus } from "../shell/LiaisonDrawer";
import { day } from "./activity";
import { Button, Card, cx, Empty, ErrorNote, Facts, Icon, PageHeader, SearchInput, Segmented, Skeleton, Stat, StatGrid, TierBadge } from "../ui";

type Bucket = "needs" | "moving" | "done" | "stopped";
const BUCKET: Record<string, Bucket> = {
  needs_input: "needs", draft: "needs",
  pending: "moving", suggested: "moving", open: "moving", todo: "moving", in_progress: "moving", blocked: "moving", waiting: "moving", queued: "moving",
  done: "done", approved: "done", signed: "done", verified: "done", sent: "done", advised: "done",
  refused: "stopped", failed: "stopped", cancelled: "stopped", rejected: "stopped",
};
const bucketOf = (i: LiaisonActivityItem): Bucket => BUCKET[i.status] ?? "moving";

type Step = { label: string; state: "done" | "now" | "todo" | "stopped" };
/** The request's road so far: asked, routed, then where it is now and what is left. */
function stepsOf(i: LiaisonActivityItem): Step[] {
  const s = i.status;
  const asked: Step = { label: "Asked", state: "done" };
  if (s === "needs_input") return [asked, { label: "Waiting on your answer", state: "now" }, { label: "Routed", state: "todo" }, { label: "Done", state: "todo" }];
  const routed: Step = { label: "Routed", state: "done" };
  if (BUCKET[s] === "stopped") return [asked, routed, { label: liveStatus(s).label, state: "stopped" }];
  if (["pending", "suggested", "draft"].includes(s)) return [asked, routed, { label: s === "draft" ? "Waiting for your signature" : "Waiting for sign-off", state: "now" }, { label: "Signed", state: "todo" }];
  if (["approved", "signed", "verified"].includes(s)) return [asked, routed, { label: "Sent for sign-off", state: "done" }, { label: liveStatus(s).label, state: "done" }];
  if (BUCKET[s] === "done") return [asked, routed, { label: liveStatus(s).label, state: "done" }];
  return [asked, routed, { label: s === "blocked" ? "Waiting on other work" : "With the team", state: "now" }, { label: "Done", state: "todo" }];
}

function Steps({ steps }: { steps: Step[] }) {
  return (
    <ol className="flex flex-wrap items-center gap-y-2">
      {steps.map((st, n) => (
        <li key={n} className="flex items-center">
          <span className={cx("flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11.5px] font-semibold",
            st.state === "done" && "bg-primary-soft text-primary", st.state === "now" && "bg-t2-bg text-t2 ring-1 ring-t2-line",
            st.state === "todo" && "bg-well text-faint", st.state === "stopped" && "bg-critical-bg text-critical")}>
            <Icon size={14} fill name={st.state === "done" ? "check_circle" : st.state === "now" ? "pending" : st.state === "stopped" ? "block" : "radio_button_unchecked"} />
            {st.label}
          </span>
          {n < steps.length - 1 && <span className={cx("mx-1 h-px w-4", st.state === "done" ? "bg-primary/50" : "bg-line-strong")} />}
        </li>
      ))}
    </ol>
  );
}

type Group = "day" | "patient" | "kind";
type Filter = "all" | Bucket;

export function ChatActivity() {
  const { approvals, tasks, go, liaisonOpen, toggleLiaison } = useHeal();
  const [tick, setTick] = useState(0);
  useEffect(() => { const t = setInterval(() => setTick((x) => x + 1), 20_000); return () => clearInterval(t); }, []);
  const { data, error, loading } = useApi<{ items: LiaisonActivityItem[] }>(
    `/api/liaison/activity?limit=200&t=${approvals.length}-${tasks.filter((t) => t.status === "done").length}-${tick}`);
  const [filter, setFilter] = useState<Filter>("all");
  const [group, setGroup] = useState<Group>("day");
  const [kinds, setKinds] = useState<Set<string>>(new Set());
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<string | null>(null);

  const items = useMemo(() => data?.items ?? [], [data]);
  const count = (b: Bucket) => items.filter((i) => bucketOf(i) === b).length;
  const kindList = useMemo(() => {
    const m = new Map<string, number>();
    items.forEach((i) => m.set(i.label, (m.get(i.label) ?? 0) + 1));
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [items]);
  const shown = items.filter((i) => (filter === "all" || bucketOf(i) === filter) && (!kinds.size || kinds.has(i.label))
    && (!q || `${i.label} ${i.text} ${i.summary} ${i.patient ?? ""} ${i.mrn ?? ""} ${i.id}`.toLowerCase().includes(q.toLowerCase())));
  const groups = useMemo(() => {
    const m = new Map<string, LiaisonActivityItem[]>();
    for (const i of shown) {
      const k = group === "day" ? day(i.created_at) : group === "patient" ? i.patient ?? "No patient" : i.label;
      m.set(k, [...(m.get(k) ?? []), i]);
    }
    return [...m.entries()];
  }, [shown, group]);

  const chat = (text: string) => { if (!liaisonOpen) toggleLiaison(); setTimeout(() => draftInChat(text), 60); };
  const toggleKind = (k: string) => setKinds((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  const pick = (f: Filter) => setFilter((x) => (x === f ? "all" : f));
  const cleared = filter === "all" && !kinds.size && !q;

  return (
    <>
      <PageHeader eyebrow="Your work" title="Activity" info="Activity"
        subtitle="Everything you asked Chat to do, and where each one stands now. It moves on its own when someone signs, finishes or replies."
        actions={<>
          <span className="text-[12px] text-muted">{data ? "Live, updates every 20 seconds" : ""}</span>
          <Button variant="primary" onClick={() => { if (!liaisonOpen) toggleLiaison(); }} className="pl-1.5">
            <Mascot size={24} still /> Ask Chat
          </Button>
        </>} />

      <StatGrid>
        <Stat weight="hero" label="Needs you" value={count("needs")} icon="front_hand" tone={count("needs") ? "warn" : "ok"} onClick={() => pick("needs")}
          hint={count("needs") ? "An answer or a signature from you" : "Nothing is waiting on you"} />
        <Stat label="On the way" value={count("moving")} icon="pending" tone="info" onClick={() => pick("moving")} />
        <Stat label="Done" value={count("done")} icon="check_circle" tone="ok" onClick={() => pick("done")} />
        <Stat weight="minor" label="Stopped" value={count("stopped")} icon="block" onClick={() => pick("stopped")} />
      </StatGrid>

      <Card bodyClass="">
        <div className="space-y-3 border-b border-line px-4 py-3">
          <div className="flex flex-wrap items-center gap-3">
            <Segmented value={filter} onChange={setFilter} options={[
              { id: "all", label: "All", count: items.length }, { id: "needs", label: "Needs you" }, { id: "moving", label: "On the way" },
              { id: "done", label: "Done" }, { id: "stopped", label: "Stopped" },
            ]} />
            <SearchInput value={q} onChange={setQ} placeholder="Search by patient, MRN, words or reference" className="w-full sm:ml-auto sm:w-72" />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-label font-semibold uppercase text-faint">Sort by</span>
            <Segmented value={group} onChange={setGroup} options={[{ id: "day", label: "Day" }, { id: "patient", label: "Patient" }, { id: "kind", label: "Kind" }]} />
            {kindList.length > 1 && <span className="ml-2 text-label font-semibold uppercase text-faint">Kind</span>}
            {kindList.length > 1 && kindList.map(([k, n]) => (
              <button key={k} onClick={() => toggleKind(k)} aria-pressed={kinds.has(k)}
                className={cx("fx-toggle h-7 rounded-full border px-2.5 text-[12px] font-medium",
                  kinds.has(k) ? "border-primary bg-primary text-on-primary" : "border-line bg-surface text-ink-2 hover:border-line-strong")}>
                {k} <span className="tnum opacity-70">{n}</span>
              </button>
            ))}
            {!cleared && <button onClick={() => { setFilter("all"); setKinds(new Set()); setQ(""); }} className="ml-auto text-[12px] font-semibold text-primary hover:underline">Clear filters</button>}
          </div>
        </div>

        {error && <div className="p-4"><ErrorNote error={error} /></div>}
        {loading && !data && <div className="space-y-2 p-4">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-12" />)}</div>}
        {data && shown.length === 0 && (
          <Empty icon="forum" title={items.length ? "Nothing matches" : "Nothing asked yet"}
            action={items.length ? undefined : <Button variant="primary" icon="forum" onClick={() => { if (!liaisonOpen) toggleLiaison(); }}>Open Chat</Button>}>
            {items.length ? "Try another filter." : "Ask Chat for something, like a bed, a triage or a dose check. It shows up here and keeps its status up to date."}
          </Empty>
        )}

        {groups.map(([label, list]) => {
          const pid = group === "patient" ? list.find((i) => i.patient_id)?.patient_id : null;
          return (
            <section key={label}>
              <div className="flex items-center justify-between bg-canvas/70 px-4 py-1.5">
                <p className="text-label font-semibold uppercase text-muted">{label} · {list.length}</p>
                {pid && <button onClick={() => go("patient", pid)} className="flex items-center gap-0.5 text-[12px] font-semibold text-primary hover:underline">Open patient <Icon name="chevron_right" size={14} /></button>}
              </div>
              <ul className="stagger divide-y divide-line">
                {list.map((i) => {
                  const s = liveStatus(i.status);
                  const expanded = open === i.id;
                  return (
                    <li key={i.id} className={cx(expanded && "bg-canvas/60")}>
                      <button onClick={() => setOpen(expanded ? null : i.id)} aria-expanded={expanded}
                        className="flex w-full items-center gap-3 px-4 py-2.5 text-left transition-colors hover:bg-canvas">
                        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full" style={{ color: s.color, background: `color-mix(in srgb, ${s.color} 12%, transparent)` }}>
                          <Icon name={s.icon} size={17} fill />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-semibold">{i.label}{i.patient && group !== "patient" ? ` · ${i.patient}` : ""}</span>
                          <span className="block truncate text-[12px] text-muted">“{i.text}”</span>
                        </span>
                        <span className="hidden shrink-0 text-right sm:block">
                          <span className="block text-[12px] font-semibold" style={{ color: s.color }}>{s.label}</span>
                          <span className="block text-[11px] text-faint tnum">{group === "day" ? clock(i.created_at) : ago(i.created_at)}</span>
                        </span>
                        <Icon name={expanded ? "expand_less" : "expand_more"} size={18} className="shrink-0 text-faint" />
                      </button>
                      {expanded && (
                        <div className="space-y-3 px-4 pb-4 pl-[60px] animate-rise">
                          <Steps steps={stepsOf(i)} />
                          <p className="leading-[19px] text-ink-2">{i.summary}</p>
                          <Facts cols={4} items={[
                            ["Now", <span key="n" style={{ color: s.color }} className="font-semibold">{s.label}</span>],
                            ["With", i.by && !/^waiting/i.test(i.by) ? titleCase(i.by) : "–"],
                            ["Patient", i.patient ? `${i.patient}${i.mrn ? ` · ${i.mrn}` : ""}` : "–"],
                            ["Asked", new Date(i.created_at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })],
                            ["Last change", ago(i.updated_at)],
                            ["Asked as", titleCase(i.role.replace(/_/g, " "))],
                            ["Tier", <TierBadge key="t" tier={i.tier} />],
                            ["Reference", <span key="r" className="font-mono text-faint">{i.id}</span>],
                          ]} />
                          <div className="flex flex-wrap gap-2">
                            {i.link && <Button size="sm" variant="primary" icon="open_in_new" onClick={() => go(i.link!.view, i.link!.param || undefined)}>{i.link.label}</Button>}
                            {i.patient_id && i.link?.view !== "patient" && <Button size="sm" icon="person" onClick={() => go("patient", i.patient_id!)}>Open patient</Button>}
                            {i.status === "needs_input" && <Button size="sm" variant="approve-soft" icon="reply" onClick={() => chat("")}>Answer in Chat</Button>}
                            <Button size="sm" icon="chat" onClick={() => chat(`About ${i.label.toLowerCase()}${i.patient ? ` for ${i.patient}` : ""} (${i.id}): `)}>Follow up in Chat</Button>
                            {bucketOf(i) === "stopped" && <Button size="sm" icon="replay" onClick={() => chat(i.text)}>Ask again</Button>}
                            <Button size="sm" variant="ghost" icon="content_copy"
                              onClick={() => navigator.clipboard?.writeText(i.id).then(() => toast(`Reference ${i.id} copied`), () => undefined)}>Copy reference</Button>
                          </div>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })}
      </Card>
    </>
  );
}
