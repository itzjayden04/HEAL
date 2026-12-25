"use client";
import { useState } from "react";
import { patch } from "@/lib/api";
import { agentFace } from "@/lib/format";
import { DEPARTMENT_LABEL, ROLE_ICON, ROLE_LABEL, roleColor } from "@/lib/roles";
import { useHeal } from "@/lib/store";
import { useApi } from "@/lib/useApi";
import type { Agent, ManifestSummary, Tier, Tool } from "@/lib/types";
import { SkeletonRows } from "../skeleton";
import { Card, cx, ErrorNote, Figures, Icon, IconTile, Info, PageHeader, Pill, Tabs, TierBadge, tableCls, Skeleton } from "../ui";

function Toggle({ on, onChange, disabled }: { on: boolean; onChange: () => void; disabled?: boolean }) {
  return (
    <button role="switch" aria-checked={on} disabled={disabled} onClick={onChange}
      className={cx("relative h-6 w-10 rounded-full transition-colors", on ? "bg-sys-green" : "bg-line-strong")}>
      <span className={cx("absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all", on ? "left-[18px]" : "left-0.5")} />
    </button>
  );
}

export function Governance() {
  const { agents, reload, persona } = useHeal();
  const { data: tools } = useApi<Tool[]>("/api/tools");
  const { data: roles } = useApi<ManifestSummary[]>("/api/manifests");
  const [tab, setTab] = useState<"agents" | "tools" | "roles">("agents");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const tierCount = (t: Tier) => tools?.filter((x) => x.tier === t).length ?? 0;

  async function toggle(a: Agent) {
    setBusy(a.name); setErr(null);
    try { await patch(`/api/agents/${a.name}`, { enabled: !a.enabled, changed_by: persona.name }); await reload(); }
    catch (e) { setErr((e as Error).message); } finally { setBusy(null); }
  }

  return (
    <>
      <PageHeader eyebrow="Administration" title="Agent governance" info="Tier" help="Which agents run, their tools, and how far each may act alone. Agents never change a clinical record by themselves." />
      <div className="mb-5 flex items-start gap-3 rounded-xl border border-t2-line bg-t2-bg/70 p-4">
        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-surface text-t2"><Icon name="gpp_maybe" size={19} /></span>
        <div>
          <p className="font-semibold text-ink">Agents can only ask. A person signs.</p>
          <p className="mt-0.5 text-ink-2">Agents never change a clinical record.</p>
        </div>
      </div>
      <Figures items={[
        { label: "Agents running", value: `${agents.filter((a) => a.enabled).length}/${agents.length}` },
        { label: "Done without asking", value: tierCount("T1"), info: "T1" },
        { label: "Needs a signature", value: tierCount("T2"), info: "T2" },
        { label: "Read only", value: tierCount("T0"), info: "T0" },
      ]} />
      <Tabs className="mb-4" value={tab} onChange={setTab} tabs={[
        { id: "agents", label: "Agents", count: agents.length }, { id: "tools", label: "Tools", count: tools?.length }, { id: "roles", label: "Work types", count: roles?.length },
      ]} />
      {err && <div className="mb-4"><ErrorNote error={err} /></div>}

      {tab === "agents" && (
        <Card bodyClass="">
          <ul className="divide-y divide-line">
            {/* One identity per agent. This page is where an administrator decides what each of the forty-one
                may do, and every row used to carry the same mascot face and the same first name, so the list
                read as one actor repeated rather than forty-one. Each row now wears the role it works for. */}
            {agents.map((a) => {
              const face = agentFace(a.name, a.display_name);
              return (
              <li key={a.name} className="flex flex-wrap items-center gap-4 px-4 py-3.5">
                <IconTile icon={face.icon} size={36} neutral className={cx(!a.enabled && "opacity-40")} />
                <div className="min-w-48 flex-1">
                  <p className="font-medium">{face.label} <Info text={a.description} label={`About ${face.label} agent`} /></p>
                </div>
                <Pill>{DEPARTMENT_LABEL[a.department] ?? a.department}</Pill>
                <span className="w-24 text-caption text-muted tnum">{a.tools.length} tools</span>
                <TierBadge tier={a.max_tier} code />
                <Toggle on={a.enabled} disabled={busy === a.name} onChange={() => toggle(a)} />
              </li>
              );
            })}
          </ul>
        </Card>
      )}

      {tab === "tools" && (
        <Card bodyClass="">
          {!tools && <SkeletonRows n={8} tile={false} />}
          <div className="overflow-x-auto">
            <table className={cx(tableCls, "min-w-[680px]")}>
              <thead><tr>
                <th>Tool</th><th>Department</th><th>Tier</th><th>Human approver</th>
              </tr></thead>
              <tbody>
                {tools?.map((t) => (
                  <tr key={t.name}>
                    <td><p className="font-medium">{t.display_name}</p><p className="font-mono text-caption text-muted">{t.name}</p></td>
                    <td className="text-ink-2">{DEPARTMENT_LABEL[t.department] ?? t.department}</td>
                    <td><TierBadge tier={t.tier} code /></td>
                    {/* "–" read as missing data. A tool that drafts or reads needs no signature, and says so. */}
                    <td className="text-ink-2">{t.approver_role ? ROLE_LABEL[t.approver_role] : <span className="text-muted">No signature needed</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {tab === "roles" && (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {!roles && Array.from({ length: 9 }, (_, i) => <Skeleton key={i} className="h-[74px] rounded-card" />)}
          {roles?.map((r) => (
            <Card key={r.role} bodyClass="p-4">
              <div className="flex items-center gap-3">
                <IconTile icon={ROLE_ICON[r.role] ?? "person"} color={roleColor(r.color)} size={34} />
                <div className="min-w-0">
                  <p>{r.display_name}</p>
                  <p className="text-caption text-muted">{DEPARTMENT_LABEL[r.department]}</p>
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}
    </>
  );
}
