"use client";
import { navIcon } from "@/lib/roles";
import { useHeal } from "@/lib/store";
import { cx, Dot, Icon, TierBadge } from "../ui";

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
      className={cx(
        "group flex h-9 w-full items-center gap-3 rounded-lg px-2.5 text-left text-body transition-colors",
        active ? "bg-primary-soft font-medium text-primary" : "text-ink-2 hover:bg-well hover:text-ink",
      )}
    >
      <Icon name={icon} size={19} className={active ? "text-primary" : "text-faint group-hover:text-muted"} fill={active} />
      <span className="hidden flex-1 truncate lg:block">{label}</span>
      {!!count && (
        <span className={cx("hidden rounded-full px-1.5 text-[11px] font-semibold tnum lg:block", urgent ? "bg-t2-bg text-t2" : "text-muted")}>{count}</span>
      )}
    </button>
  );
}

export function Sidebar() {
  const { manifest, agents, view, go } = useHeal();
  const counts = useCounts();
  const mine = agents.filter((a) => manifest?.manifest.agents.includes(a.name));
  const nav = manifest?.manifest.nav ?? [];

  return (
    <aside className="hidden w-16 shrink-0 flex-col border-r border-line bg-surface md:flex lg:w-60">
      <nav className="flex-1 space-y-0.5 overflow-y-auto p-3 scrollbar-thin">
        <NavItem icon="home" label="Overview" active={view === "home"} onClick={() => go("home")} />
        {nav.map((n) => (
          <NavItem key={n.id} icon={navIcon(n.icon)} label={n.label} active={view === n.id} count={counts[n.id]} urgent={n.id === "approvals"} onClick={() => go(n.id)} />
        ))}

        {mine.length > 0 && (
          <div className="hidden pt-6 lg:block">
            <p className="px-2.5 pb-2 text-label font-semibold uppercase text-faint">Your agents</p>
            <ul className="space-y-0.5">
              {mine.map((a) => (
                <li key={a.name} title={a.description} className="flex h-8 items-center gap-2.5 rounded-lg px-2.5 text-ink-2">
                  <Dot className={a.enabled ? "bg-emerald-500" : "bg-line-strong"} />
                  <span className={cx("flex-1 truncate", !a.enabled && "text-faint line-through")}>{a.display_name}</span>
                  <TierBadge tier={a.max_tier} short />
                </li>
              ))}
            </ul>
          </div>
        )}
      </nav>
      <div className="hidden border-t border-line px-5 py-3 text-[11px] text-faint lg:block">
        <span className="flex items-center gap-1.5"><Icon name="shield" size={14} /> Synthetic demo data only</span>
      </div>
    </aside>
  );
}

export function MobileNav() {
  const { manifest, view, go } = useHeal();
  const counts = useCounts();
  const items = [{ id: "home", label: "Overview", icon: "home" }, ...(manifest?.manifest.nav ?? []).slice(0, 4).map((n) => ({ ...n, icon: navIcon(n.icon) }))];
  return (
    <nav className="fixed inset-x-0 bottom-0 z-30 flex border-t border-line bg-surface/95 backdrop-blur md:hidden">
      {items.map((n) => (
        <button key={n.id} onClick={() => go(n.id)} className={cx("relative flex flex-1 flex-col items-center gap-0.5 py-2 text-[10px]", view === n.id ? "text-primary" : "text-muted")}>
          <Icon name={n.icon} size={21} fill={view === n.id} />
          <span className="max-w-16 truncate">{n.label}</span>
          {!!counts[n.id] && <span className="absolute top-1 right-[calc(50%-18px)] h-1.5 w-1.5 rounded-full bg-t2-edge" />}
        </button>
      ))}
    </nav>
  );
}
