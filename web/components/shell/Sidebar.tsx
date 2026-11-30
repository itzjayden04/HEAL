"use client";
import { navIcon } from "@/lib/roles";
import { useHeal } from "@/lib/store";
import { Buddy } from "../buddy";
import { cx, Dot, Icon, IconTile, TierBadge } from "../ui";

function useCounts() {
  const { pending, tasks, role, encounters, approvals } = useHeal();
  const open = (r: string) => tasks.filter((t) => t.assigned_role === r && t.status !== "done").length;
  return {
    approvals: pending.length,
    tasks: open(role),
    triage: encounters.filter((e) => e.department === "ed" && !e.triage_level).length,
    "my-patients": encounters.filter((e) => e.department === "ed").length,
    worklist: approvals.filter((a) => a.action === "imaging_order" && a.status !== "rejected").length,
    verify: approvals.filter((a) => a.action === "medication_order" && a.status === "approved").length,
    arrivals: encounters.filter((e) => e.department === "ed" && e.status === "waiting").length,
  } as Record<string, number>;
}

function NavItem({ icon, label, active, count, onClick, urgent }: {
  icon: string; label: string; active: boolean; count?: number; onClick: () => void; urgent?: boolean;
}) {
  return (
    <button
      onClick={onClick}
      title={label}
      aria-current={active ? "page" : undefined}
      className={cx(
        "fx-nav group relative flex h-10 w-full items-center gap-3 rounded-[11px] px-2 text-left text-body",
        active ? "bg-primary/12 font-semibold text-ink" : "text-ink-2 hover:bg-ink/[0.05] hover:text-ink",
      )}
    >
      <span className="fx-glyph"><IconTile icon={icon} size={28} /></span>
      <span className="hidden flex-1 truncate lg:block">{label}</span>
      {!!count && (
        <span className={cx("hidden h-5 min-w-5 place-items-center rounded-full px-1.5 text-[11px] font-bold tnum lg:grid",
          urgent ? "bg-sys-orange text-white" : "bg-well text-muted")}>{count}</span>
      )}
      {!!count && urgent && <span className="absolute top-1.5 left-7 h-2 w-2 rounded-full bg-sys-orange ring-2 ring-surface lg:hidden" />}
    </button>
  );
}

export function Sidebar({ side = "left" }: { side?: "left" | "right" }) {
  const { manifest, agents, view, go, togglePanel, agentLook } = useHeal();
  const counts = useCounts();
  const mine = agents.filter((a) => manifest?.manifest.agents.includes(a.name));
  const nav = manifest?.manifest.nav ?? [];

  return (
    <aside className={cx("hidden w-[68px] shrink-0 flex-col border-line/70 bg-surface/60 md:flex lg:w-64", side === "left" ? "border-r slide-from-left" : "border-l slide-from-right")}>
      <div className="flex h-11 shrink-0 items-center justify-center gap-2 px-3 pt-2 lg:justify-between">
        <p className="hidden truncate px-2 text-[11px] font-semibold uppercase tracking-[0.06em] text-faint lg:block">{manifest?.display_name ?? "Workspace"}</p>
        <button aria-label="Hide navigation" title="Hide navigation (Ctrl+B)" onClick={() => togglePanel("nav")}
          className="fx-icon grid h-8 w-8 shrink-0 place-items-center rounded-full text-muted hover:bg-well hover:text-ink">
          <Icon name={side === "left" ? "left_panel_close" : "right_panel_close"} size={18} />
        </button>
      </div>
      <nav className="flex-1 overflow-y-auto px-3 pb-3 scrollbar-thin">
        <div className="stagger space-y-0.5">
          <NavItem icon="home" label="Overview" active={view === "home"} onClick={() => go("home")} />
          <NavItem icon="smart_toy" label="My agent" active={view === "agent"} onClick={() => go("agent")} />
          {nav.map((n) => (
            <NavItem key={n.id} icon={navIcon(n.icon)} label={n.label} active={view === n.id} count={counts[n.id]} urgent={n.id === "approvals"} onClick={() => go(n.id)} />
          ))}
        </div>

        {mine.length > 0 && (
          <div className="hidden pt-6 lg:block">
            <p className="px-2 pb-2 text-[11px] font-semibold uppercase tracking-[0.06em] text-faint">Your agents</p>
            <ul className="space-y-0.5">
              {mine.map((a) => (
                <li key={a.name} title={a.description} className="flex h-8 items-center gap-2.5 rounded-lg px-2 text-ink-2">
                  <Dot className={a.enabled ? "bg-sys-green" : "bg-line-strong"} />
                  <span className={cx("flex-1 truncate", !a.enabled && "text-faint line-through")}>{a.display_name}</span>
                  <TierBadge tier={a.max_tier} short />
                </li>
              ))}
            </ul>
          </div>
        )}
      </nav>
      <button onClick={() => go("agent")} title={`${agentLook.name}: open your agent`}
        className="fx-soft m-3 mt-0 flex items-center gap-2.5 rounded-2xl bg-well/70 p-2 text-left hover:bg-well lg:p-2.5">
        <Buddy kind={agentLook.avatar} size={36} />
        <span className="hidden min-w-0 flex-1 leading-tight lg:block">
          <span className="block truncate text-[13px] font-semibold">{agentLook.name}</span>
          <span className="flex items-center gap-1 text-[11px] text-muted"><Dot className="bg-sys-green" /> Ready to help</span>
        </span>
        <Icon name="chevron_right" size={16} className="hidden text-faint lg:block" />
      </button>
    </aside>
  );
}

export function MobileNav() {
  const { manifest, view, go } = useHeal();
  const counts = useCounts();
  const items = [{ id: "home", label: "Overview", icon: "home" }, ...(manifest?.manifest.nav ?? []).slice(0, 4).map((n) => ({ ...n, icon: navIcon(n.icon) }))];
  return (
    <nav className="material fixed inset-x-0 bottom-0 z-30 flex border-t border-line/70 pb-[env(safe-area-inset-bottom)] md:hidden">
      {items.map((n) => (
        <button key={n.id} onClick={() => go(n.id)} aria-current={view === n.id ? "page" : undefined}
          className={cx("fx-toggle relative flex flex-1 flex-col items-center gap-0.5 py-2 text-[10px]", view === n.id ? "text-primary" : "text-muted")}>
          <Icon name={n.icon} size={21} fill={view === n.id} />
          <span className="max-w-16 truncate">{n.label}</span>
          {!!counts[n.id] && <span className="absolute top-1 right-[calc(50%-18px)] h-1.5 w-1.5 rounded-full bg-t2-edge" />}
        </button>
      ))}
    </nav>
  );
}
