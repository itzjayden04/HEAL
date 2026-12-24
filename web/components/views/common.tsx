"use client";
import { Fragment, useEffect, useRef, useState } from "react";
import { agentFace, clock } from "@/lib/format";
import { ROLE_LABEL } from "@/lib/roles";
import { useHeal } from "@/lib/store";
import { useApi } from "@/lib/useApi";
import type { AuditEntry, Tier } from "@/lib/types";
import { ApprovalCard } from "../clinical";
import { useSettle } from "../motion";
import { useQueueKeys } from "../shell/focus";
import {
  Avatar, Card, cx, Empty, ErrorNote, Icon, IconTile, PageHeader, Pill, SearchInput, Segmented, Skeleton, Tabs, TierBadge, tableCls } from "../ui";

// ---------------------------------------------------------------- sign-offs
export function Approvals() {
  const { approvals, role, param, pending } = useHeal();
  const [tab, setTab] = useState<"mine" | "others" | "decided">("mine");
  const others = approvals.filter((a) => a.status === "pending" && a.required_role !== role);
  const decided = approvals.filter((a) => a.status !== "pending").sort((a, b) => +new Date(b.decided_at!) - +new Date(a.decided_at!));
  const list = tab === "mine" ? pending : tab === "others" ? others : decided;

  // Working through the queue. Signing a card removes it, and the page used to leave the person to find their
  // place again: how many are left, and which one is next. Both are answered here, and the selection moves by
  // position, so J and K land where the eye already is.
  const [batch, setBatch] = useState<number[]>(() => pending.map((a) => a.id));
  const [at, setAt] = useState(0);
  const [moved, setMoved] = useState(0); // bumped only when the person (or a decision) moves the selection
  const card = useRef(new Map<number, HTMLDivElement | null>());
  // The word on a card as it leaves is the record's own status, never the button that was pressed.
  const queue = useSettle<HTMLDivElement>(tab, (id) => {
    const now = approvals.find((a) => String(a.id) === id)?.status;
    return now === "approved" ? { text: "Signed", icon: "check_circle", tone: "text-ok" }
      : now === "rejected" ? { text: "Rejected", icon: "block", tone: "text-critical" } : null;
  });
  const waitingIds = pending.map((a) => a.id).join(",");
  useEffect(() => {
    // Anything new that arrives while the queue is open joins the same sitting, so the total stays honest.
    setBatch((b) => [...b, ...pending.filter((a) => !b.includes(a.id)).map((a) => a.id)]);
  }, [waitingIds]); // eslint-disable-line react-hooks/exhaustive-deps
  const done = batch.filter((id) => !pending.some((p) => p.id === id)).length;
  const here = Math.min(at, Math.max(0, list.length - 1));
  const selected = list[here];

  // Only a deliberate move scrolls or takes focus. A refresh in the background must not pull the page about
  // while someone is reading a card.
  useEffect(() => {
    if (!moved) return;
    const el = selected && card.current.get(selected.id);
    if (!el) return;
    el.scrollIntoView({ behavior: "smooth", block: "center" });
    // The card takes focus, never a button inside it: the next key press must not sign an order unread.
    el.focus({ preventScroll: true });
  }, [moved, here]); // eslint-disable-line react-hooks/exhaustive-deps

  const moveTo = (i: number) => { setAt(Math.max(0, Math.min(list.length - 1, i))); setMoved((m) => m + 1); };

  /** Where to go once this card is decided: the one that takes its place, or the one above when it was last. */
  function moveOn(id: number) {
    const i = list.findIndex((x) => x.id === id);
    setAt(Math.max(0, Math.min(i, list.length - 2)));
    setMoved((m) => m + 1);
  }

  /**
   * Enter shows the confirmation on the selected card. The strip belongs to the card itself
   * (components/clinical.tsx) and only a medicine has a first stage that opens it without signing — every
   * other card's button signs the moment it is pressed, so there Enter only moves focus and waits for a
   * deliberate press. Nothing here signs anything.
   */
  function press(label: RegExp, medicineOnly: boolean) {
    const el = selected && card.current.get(selected.id);
    if (!el) return;
    if (medicineOnly && selected.action !== "medication_order") { el.focus({ preventScroll: true }); return; }
    const hit = [...el.querySelectorAll<HTMLButtonElement>("button")].find((b) => label.test((b.textContent ?? "").trim()));
    if (hit) hit.click(); else el.focus({ preventScroll: true });
  }

  useQueueKeys(tab === "mine" && list.length > 0, (what) => {
    if (what === "next") moveTo(here + 1);
    else if (what === "prev") moveTo(here - 1);
    else if (what === "open") press(/^sign for this medicine/i, true);
    else press(/^cancel$/i, false); // back out of the confirmation; it never signs
  });

  useEffect(() => {
    if (!param) return;
    const a = approvals.find((x) => String(x.id) === param);
    if (a) setTab(a.status !== "pending" ? "decided" : a.required_role === role ? "mine" : "others");
    setTimeout(() => document.getElementById(`approval-${param}`)?.scrollIntoView({ behavior: "smooth", block: "center" }), 80);
  }, [param]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader
        eyebrow="Waiting for your signature"
        title="Sign-offs"
        info="Sign-off"
        help="Agents only suggest. Each suggestion waits here until the right clinician signs or rejects it."
      />
      <Tabs className="mb-5" value={tab} onChange={setTab} tabs={[
        { id: "mine", label: "For you", count: pending.length },
        { id: "others", label: "Waiting on others", count: others.length },
        { id: "decided", label: "Decided", count: decided.length },
      ]} />
      {tab === "mine" && batch.length > 1 && done > 0 && (
        <p role="status" className="mb-3 flex items-center gap-2 text-body text-muted">
          <Icon name="task_alt" size={16} className="text-ok" />
          {done} of {batch.length} signed or rejected{pending.length ? `. ${pending.length} to go.` : ". That is all of them."}
        </p>
      )}
      <div ref={queue} className="relative flex flex-col gap-3">
      {list.length === 0 ? (
        <Card>
          <Empty icon="verified" title={tab === "mine" ? "Nothing waiting for you" : "Nothing here"}>
            {tab === "mine" ? "New suggestions appear here." : "No suggestions in this list."}
          </Empty>
        </Card>
      ) : (
        <>
          {list.map((a, i) => (
            <div key={a.id} id={`approval-${a.id}`} data-settle={a.id} tabIndex={-1} ref={(el) => { card.current.set(a.id, el); }} className="outline-none">
              <div className={cx("rounded-xl",
                (String(a.id) === param || (tab === "mine" && moved > 0 && i === here)) && "ring-2 ring-primary/30 ring-offset-2 ring-offset-canvas")}>
                <ApprovalCard a={a} compact={tab === "decided"} onDone={() => moveOn(a.id)} />
              </div>
            </div>
          ))}
        </>
      )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- audit log
export function AuditLog() {
  const { agents } = useHeal();
  const { data, error, loading } = useApi<AuditEntry[]>("/api/audit?limit=300");
  const [who, setWho] = useState<"all" | "agent" | "human">("all");
  const [tier, setTier] = useState<Tier | "all">("all");
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<number | null>(null);
  const rows = (data ?? []).filter((e) => (who === "all" || e.actor_type === who) && (tier === "all" || e.tier === tier)
    && (!q || `${e.actor} ${e.action} ${e.role}`.toLowerCase().includes(q.toLowerCase())));

  return (
    <>
      <PageHeader eyebrow="Governance" title="Audit log" info="Audit log" help="Every agent action and human decision. Entries cannot be changed." />
      <Card bodyClass="">
        <div className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-3">
          <Segmented value={who} onChange={setWho} options={[{ id: "all", label: "Everyone" }, { id: "agent", label: "Agents" }, { id: "human", label: "Humans" }]} />
          <Segmented value={tier} onChange={setTier} options={[{ id: "all", label: "All tiers" }, { id: "T1", label: "T1" }, { id: "T2", label: "T2" }, { id: "T3", label: "T3" }]} />
          <SearchInput value={q} onChange={setQ} placeholder="Filter actor or action" className="w-full sm:ml-auto sm:w-64" />
        </div>
        {error && <div className="p-4"><ErrorNote error={error} /></div>}
        {loading && !data && <div className="space-y-2 p-4">{[0, 1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-9" />)}</div>}
        <div className="overflow-x-auto">
          <table className={cx(tableCls, "min-w-[720px]")}>
            <thead>
              <tr>
                <th>Time</th><th>Actor</th><th>Action</th>
                <th>Entity</th><th>Tier</th><th />
              </tr>
            </thead>
            <tbody className="stagger-rows">
              {rows.map((e) => {
                // An audit page answers "who did this". The same mascot face on every agent row answered
                // nothing, so each agent is shown as the role it works for, with that role's icon.
                const face = e.actor_type === "agent" ? agentFace(e.actor, agents.find((a) => a.name === e.actor)?.display_name) : null;
                return (
                <Fragment key={e.id}>
                  <tr onClick={() => setOpen(open === e.id ? null : e.id)} className="cursor-pointer hover:bg-well">
                    <td className="text-muted tnum">{clock(e.ts)}</td>
                    <td>
                      <span className="flex items-center gap-2">
                        {face ? <IconTile icon={face.icon} size={24} neutral />
                          : e.actor_type === "system" ? <span className="grid h-6 w-6 place-items-center rounded-full bg-well text-muted"><Icon name="settings" size={14} /></span>
                          : <Avatar name={e.actor} size={24} />}
                        <span className="font-medium">{face ? face.label : e.actor}</span>
                        {face ? <span className="text-caption text-muted">agent</span>
                          : e.role && (ROLE_LABEL[e.role] ?? e.role) !== e.actor && <span className="text-caption text-muted">{ROLE_LABEL[e.role] ?? e.role}</span>}
                      </span>
                    </td>
                    {/* A real button, so the row opens with the keyboard too. The row click still works. */}
                    <td>
                      <button type="button" aria-expanded={open === e.id} onClick={(ev) => { ev.stopPropagation(); setOpen(open === e.id ? null : e.id); }}
                        className="rounded bg-well px-1.5 py-0.5 font-mono text-caption text-ink-2 hover:bg-line">{e.action}</button>
                    </td>
                    <td className="text-muted">{e.entity ? `${e.entity} #${e.entity_id}` : "–"}</td>
                    <td>{e.tier && <TierBadge tier={e.tier} short />}</td>
                    <td className="text-right"><Icon name={open === e.id ? "expand_less" : "expand_more"} size={18} className="text-faint" /></td>
                  </tr>
                  {open === e.id && (
                    <tr className="bg-well">
                      <td colSpan={6} className="px-4 py-3">
                        <pre className="overflow-x-auto rounded-lg bg-[#0f172a] p-3 font-mono text-caption leading-5 text-slate-200">{JSON.stringify(e.details, null, 2)}</pre>
                      </td>
                    </tr>
                  )}
                </Fragment>
                );
              })}
            </tbody>
          </table>
          {data && rows.length === 0 && <Empty icon="receipt_long" title="No entries">Try another filter.</Empty>}
        </div>
      </Card>
    </>
  );
}
