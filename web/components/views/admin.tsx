"use client";
import { useState } from "react";
import { patch } from "@/lib/api";
import { DEPARTMENT_LABEL, ROLE_ICON, ROLE_LABEL, roleColor } from "@/lib/roles";
import { useHeal } from "@/lib/store";
import { useApi } from "@/lib/useApi";
import type { Agent, ManifestSummary, Tier, Tool } from "@/lib/types";
import { Card, cx, ErrorNote, Icon, IconTile, PageHeader, Pill, Stat, StatGrid, Tabs, TierBadge, tableCls } from "../ui";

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
      <PageHeader eyebrow="Administration" title="Agent governance" info="Tier" subtitle="Which agents run, which tools they hold, and how far each tool may act on its own." />
      <div className="mb-5 flex items-start gap-3 rounded-xl border border-t2-line bg-t2-bg/70 p-4">
        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-surface text-t2"><Icon name="gpp_maybe" size={19} /></span>
        <div>
          <p className="font-semibold text-ink">T2 tools can only create approval requests.</p>
          <p className="mt-0.5 text-ink-2">They get no database session. A guard rolls back any attempt to write a clinical record, and T3 actions can never be given to an agent.</p>
        </div>
      </div>
      <StatGrid className="mb-5">
        <Stat weight="hero" label="Agents running" ring={agents.length ? agents.filter((a) => a.enabled).length / agents.length : 0} tone="ok" hint="Pause any agent from the list below" value={`${agents.filter((a) => a.enabled).length}/${agents.length}`} icon="smart_toy" />
        <Stat info="T1" label="T1 auto tools" value={tierCount("T1")} icon="bolt" />
        <Stat info="T2" label="T2 approval tools" value={tierCount("T2")} icon="front_hand" tone="warn" />
        <Stat weight="minor" info="T0" label="Read-only tools" value={tierCount("T0")} icon="visibility" />
      </StatGrid>
      <Tabs className="mb-4" value={tab} onChange={setTab} tabs={[
        { id: "agents", label: "Agents", count: agents.length }, { id: "tools", label: "Tools", count: tools?.length }, { id: "roles", label: "Work types", count: roles?.length },
      ]} />
      {err && <div className="mb-4"><ErrorNote error={err} /></div>}

      {tab === "agents" && (
        <Card bodyClass="">
          <ul className="divide-y divide-line">
            {agents.map((a) => (
              <li key={a.name} className="flex flex-wrap items-center gap-4 px-4 py-3.5">
                <span className={cx("grid h-9 w-9 place-items-center rounded-lg", a.enabled ? "bg-primary-soft text-primary" : "bg-well text-faint")}><Icon name="smart_toy" size={19} /></span>
                <div className="min-w-48 flex-1">
                  <p className="font-medium">{a.display_name} <span className="ml-1 font-mono text-[11px] text-faint">{a.name}</span></p>
                  <p className="text-[12.5px] text-muted">{a.description}</p>
                </div>
                <Pill>{DEPARTMENT_LABEL[a.department] ?? a.department}</Pill>
                <span className="w-24 text-[12px] text-muted tnum">{a.tools.length} tools</span>
                <TierBadge tier={a.max_tier} />
                <Toggle on={a.enabled} disabled={busy === a.name} onChange={() => toggle(a)} />
              </li>
            ))}
          </ul>
        </Card>
      )}

      {tab === "tools" && (
        <Card bodyClass="">
          <div className="overflow-x-auto">
            <table className={cx(tableCls, "min-w-[680px]")}>
              <thead><tr>
                <th>Tool</th><th>Department</th><th>Tier</th><th>Human approver</th>
              </tr></thead>
              <tbody>
                {tools?.map((t) => (
                  <tr key={t.name}>
                    <td><p className="font-medium">{t.display_name}</p><p className="font-mono text-[11.5px] text-muted">{t.name}</p></td>
                    <td className="text-ink-2">{DEPARTMENT_LABEL[t.department] ?? t.department}</td>
                    <td><TierBadge tier={t.tier} /></td>
                    <td className="text-ink-2">{t.approver_role ? ROLE_LABEL[t.approver_role] : <span className="text-faint">–</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {tab === "roles" && (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {roles?.map((r) => (
            <Card key={r.role} bodyClass="p-4">
              <div className="flex items-center gap-3">
                <IconTile icon={ROLE_ICON[r.role] ?? "person"} color={roleColor(r.color)} size={34} />
                <div className="min-w-0">
                  <p>{r.display_name}</p>
                  <p className="text-[12px] text-muted">{DEPARTMENT_LABEL[r.department]}</p>
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}
    </>
  );
}
