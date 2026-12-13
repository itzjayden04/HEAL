"use client";
import { Fragment, useEffect, useState } from "react";
import { clock, titleCase } from "@/lib/format";
import { ROLE_LABEL } from "@/lib/roles";
import { useHeal } from "@/lib/store";
import { useApi } from "@/lib/useApi";
import type { AuditEntry, Tier } from "@/lib/types";
import { ApprovalCard } from "../clinical";
import {
  Avatar, Card, cx, Empty, ErrorNote, Icon, PageHeader, Pill, SearchInput, Segmented, Skeleton, Tabs, TierBadge, tableCls } from "../ui";

// ---------------------------------------------------------------- approvals
export function Approvals() {
  const { approvals, role, param, pending } = useHeal();
  const [tab, setTab] = useState<"mine" | "others" | "decided">("mine");
  const others = approvals.filter((a) => a.status === "pending" && a.required_role !== role);
  const decided = approvals.filter((a) => a.status !== "pending").sort((a, b) => +new Date(b.decided_at!) - +new Date(a.decided_at!));
  const list = tab === "mine" ? pending : tab === "others" ? others : decided;

  useEffect(() => {
    if (!param) return;
    const a = approvals.find((x) => String(x.id) === param);
    if (a) setTab(a.status !== "pending" ? "decided" : a.required_role === role ? "mine" : "others");
    setTimeout(() => document.getElementById(`approval-${param}`)?.scrollIntoView({ behavior: "smooth", block: "center" }), 80);
  }, [param]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader
        eyebrow="Human in the loop"
        title="Approvals"
        info="Approval"
        subtitle="Agents can only suggest clinical actions. Each one waits here until the right clinician approves or rejects it."
      />
      <Tabs className="mb-5" value={tab} onChange={setTab} tabs={[
        { id: "mine", label: "For you", count: pending.length },
        { id: "others", label: "Waiting on others", count: others.length },
        { id: "decided", label: "Decided", count: decided.length },
      ]} />
      {list.length === 0 ? (
        <Card>
          <Empty icon="verified" title={tab === "mine" ? "Nothing waiting for you" : "Nothing here"}>
            {tab === "mine" ? "Every suggestion for your role has been reviewed. New ones appear here as agents draft them." : "No suggestions in this list."}
          </Empty>
        </Card>
      ) : (
        <div className="space-y-3">
          {list.map((a) => (
            <div key={a.id} id={`approval-${a.id}`} className={cx("rounded-xl", String(a.id) === param && "ring-2 ring-primary/30 ring-offset-2 ring-offset-canvas")}>
              <ApprovalCard a={a} compact={tab === "decided"} />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- audit log
export function AuditLog() {
  const { data, error, loading } = useApi<AuditEntry[]>("/api/audit?limit=300");
  const [who, setWho] = useState<"all" | "agent" | "human">("all");
  const [tier, setTier] = useState<Tier | "all">("all");
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<number | null>(null);
  const rows = (data ?? []).filter((e) => (who === "all" || e.actor_type === who) && (tier === "all" || e.tier === tier)
    && (!q || `${e.actor} ${e.action} ${e.role}`.toLowerCase().includes(q.toLowerCase())));

  return (
    <>
      <PageHeader eyebrow="Governance" title="Audit log" info="Audit log" subtitle="Every agent tool call and every human decision, append-only." />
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
              {rows.map((e) => (
                <Fragment key={e.id}>
                  <tr onClick={() => setOpen(open === e.id ? null : e.id)} className="cursor-pointer hover:bg-canvas">
                    <td className="text-muted tnum">{clock(e.ts)}</td>
                    <td>
                      <span className="flex items-center gap-2">
                        {e.actor_type === "agent" ? <span className="grid h-6 w-6 place-items-center rounded-full bg-t1-bg text-t1"><Icon name="smart_toy" size={14} /></span>
                          : e.actor_type === "system" ? <span className="grid h-6 w-6 place-items-center rounded-full bg-well text-muted"><Icon name="settings" size={14} /></span>
                          : <Avatar name={e.actor} size={24} />}
                        <span className="font-medium">{e.actor_type === "agent" ? titleCase(e.actor) : e.actor}</span>
                        {e.role && <span className="text-[12px] text-muted">{ROLE_LABEL[e.role] ?? e.role}</span>}
                      </span>
                    </td>
                    <td><code className="rounded bg-well px-1.5 py-0.5 font-mono text-[12px] text-ink-2">{e.action}</code></td>
                    <td className="text-muted">{e.entity ? `${e.entity} #${e.entity_id}` : "–"}</td>
                    <td>{e.tier && <TierBadge tier={e.tier} short />}</td>
                    <td className="text-right"><Icon name={open === e.id ? "expand_less" : "expand_more"} size={18} className="text-faint" /></td>
                  </tr>
                  {open === e.id && (
                    <tr className="bg-canvas">
                      <td colSpan={6} className="px-4 py-3">
                        <pre className="overflow-x-auto rounded-lg bg-[#0f172a] p-3 font-mono text-[12px] leading-5 text-slate-200">{JSON.stringify(e.details, null, 2)}</pre>
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
          {data && rows.length === 0 && <Empty icon="receipt_long" title="No entries">Try another filter.</Empty>}
        </div>
      </Card>
    </>
  );
}
