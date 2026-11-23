"use client";
import { useState } from "react";
import { patch } from "@/lib/api";
import { DEPARTMENT_LABEL, PERSONAS } from "@/lib/roles";
import { useHeal } from "@/lib/store";
import { useApi } from "@/lib/useApi";
import type { Agent, Tier, Tool } from "@/lib/types";
import { Avatar, Card, cx, ErrorNote, Icon, PageHeader, Pill, Stat, Tabs, TierBadge, tableCls } from "../ui";

function Toggle({ on, onChange, disabled }: { on: boolean; onChange: () => void; disabled?: boolean }) {
  return (
    <button role="switch" aria-checked={on} disabled={disabled} onClick={onChange}
      className={cx("relative h-5 w-9 rounded-full transition-colors", on ? "bg-primary" : "bg-line-strong")}>
      <span className={cx("absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all", on ? "left-[18px]" : "left-0.5")} />
    </button>
  );
}

export function Governance() {
  const { agents, reload, persona } = useHeal();
  const { data: tools } = useApi<Tool[]>("/api/tools");
  const { data: roles } = useApi<{ role: string; display_name: string; department: string }[]>("/api/manifests");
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
      <PageHeader eyebrow="Administration" title="Agent governance" subtitle="Which agents run, which tools they hold, and how far each tool may act on its own." />
      <div className="mb-5 flex items-start gap-3 rounded-xl border border-t2-line bg-t2-bg/70 p-4">
        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-surface text-t2"><Icon name="gpp_maybe" size={19} /></span>
        <div>
          <p className="font-semibold text-ink">T2 tools can only create approval requests.</p>
          <p className="mt-0.5 text-ink-2">They get no database session. A guard rolls back any attempt to write a clinical record, and T3 actions can never be given to an agent.</p>
        </div>
      </div>
      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Agents running" value={`${agents.filter((a) => a.enabled).length}/${agents.length}`} icon="smart_toy" />
        <Stat label="T1 auto tools" value={tierCount("T1")} icon="bolt" />
        <Stat label="T2 approval tools" value={tierCount("T2")} icon="front_hand" tone="warn" />
        <Stat label="Read-only tools" value={tierCount("T0")} icon="visibility" />
      </div>
      <Tabs className="mb-4" value={tab} onChange={setTab} tabs={[
        { id: "agents", label: "Agents", count: agents.length }, { id: "tools", label: "Tools", count: tools?.length }, { id: "roles", label: "Role manifests", count: roles?.length },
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
                    <td className="text-ink-2">{t.approver_role ? t.approver_role.replace("_", " ") : <span className="text-faint">–</span>}</td>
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
                <Avatar name={PERSONAS[r.role]?.name ?? r.display_name} size={34} />
                <div className="min-w-0">
                  <p>{r.display_name}</p>
                  <p className="font-mono text-[11.5px] text-muted">manifests/{r.role}.json</p>
                </div>
                {["lab_tech", "surgeon"].includes(r.role) && <Pill className="ml-auto">Stub</Pill>}
              </div>
            </Card>
          ))}
        </div>
      )}
    </>
  );
}

// ---------------------------------------------------------------- stub department
export function StubDepartment() {
  const { manifest, go } = useHeal();
  if (!manifest) return null;
  const m = manifest.manifest;
  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader eyebrow={`${DEPARTMENT_LABEL[manifest.department] ?? manifest.department} · MVP stub`} title={manifest.display_name} subtitle={m.summary} />
      <div className="mb-6 flex items-start gap-3 rounded-xl border border-line bg-surface p-4">
        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-well text-muted"><Icon name="deployed_code" size={19} /></span>
        <div>
          <p>Configured, not active in this demo</p>
          <p className="mt-0.5 text-muted">
            This department exists only as a manifest. Adding it took no new screens: the shell, navigation and agents below come straight from config.
          </p>
        </div>
      </div>
      <div className="grid gap-5 md:grid-cols-2">
        <Card title="Planned agents" icon="smart_toy" bodyClass="px-4 pb-3">
          <ul className="divide-y divide-line">
            {m.planned_agents?.map(([name, desc, tier]) => (
              <li key={name} className="flex items-start gap-3 py-3">
                <span className="mt-0.5 h-2 w-2 shrink-0 rounded-full bg-line-strong" />
                <div className="min-w-0 flex-1"><p className="font-medium">{name}</p><p className="text-[12.5px] text-muted">{desc}</p></div>
                <TierBadge tier={tier} short />
              </li>
            ))}
          </ul>
        </Card>
        <Card title="Declared tools" icon="build" bodyClass="px-4 pb-3">
          <ul className="divide-y divide-line">
            {m.planned_tools?.map(([name, tier]) => (
              <li key={name} className="flex items-center justify-between py-3">
                <code className="font-mono text-[12.5px] text-ink-2">{name}</code>
                <TierBadge tier={tier} />
              </li>
            ))}
          </ul>
        </Card>
      </div>
      <p className="mt-6 text-center text-[12px] text-muted">
        Shared tools still work here. <button onClick={() => go("tasks")} className="font-medium text-primary hover:underline">Open the task inbox</button>
      </p>
    </div>
  );
}
