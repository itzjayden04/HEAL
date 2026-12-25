"use client";
// The audit log. The sign-off queue is in signoffs.tsx.
import { Fragment, useState } from "react";
import { agentFace, clock } from "@/lib/format";
import { ROLE_LABEL } from "@/lib/roles";
import { useHeal } from "@/lib/store";
import { useApi } from "@/lib/useApi";
import type { AuditEntry, Tier } from "@/lib/types";
import { SkeletonRows } from "../skeleton";
import {
  Avatar, Card, cx, Empty, ErrorNote, Icon, IconTile, PageHeader, SearchInput, Segmented, TierBadge, tableCls } from "../ui";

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
        {loading && !data && <SkeletonRows n={7} />}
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
