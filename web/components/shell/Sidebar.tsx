"use client";
import { navIcon } from "@/lib/roles";
import { useHeal } from "@/lib/store";
import { cx, Icon, IconTile } from "../ui";
import { useInboxCount } from "../views/inbox";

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
  const { manifest, view, go } = useHeal();
  const counts = useCounts();
  const unread = useInboxCount();
  const nav = manifest?.manifest.nav ?? [];

  return (
    <aside className={cx("hidden w-[68px] shrink-0 flex-col border-line/70 bg-surface/60 md:flex lg:w-60", side === "left" ? "border-r slide-from-left" : "border-l slide-from-right")}>
      <p className="hidden h-11 shrink-0 items-end truncate px-5 pb-2 text-[11px] font-semibold uppercase tracking-[0.06em] text-faint lg:flex">{manifest?.display_name ?? "Workspace"}</p>
      <nav className="flex-1 overflow-y-auto px-3 pt-3 pb-3 scrollbar-thin lg:pt-0">
        <div className="stagger space-y-0.5">
          <NavItem icon="home" label="Overview" active={view === "home"} onClick={() => go("home")} />
          <NavItem icon="notifications" label="Notifications" active={view === "notifications"} count={unread} urgent onClick={() => go("notifications")} />
          {nav.map((n) => (
            <NavItem key={n.id} icon={navIcon(n.icon)} label={n.label} active={view === n.id} count={counts[n.id]} urgent={n.id === "approvals"} onClick={() => go(n.id)} />
          ))}
          <NavItem icon="smart_toy" label="My agent" active={view === "agent"} onClick={() => go("agent")} />
        </div>
      </nav>
    </aside>
  );
}

export function MobileNav() {
  const { manifest, view, go } = useHeal();
  const counts: Record<string, number> = { ...useCounts(), notifications: useInboxCount() };
  const items = [{ id: "home", label: "Overview", icon: "home" }, { id: "notifications", label: "Inbox", icon: "notifications" },
    ...(manifest?.manifest.nav ?? []).slice(0, 3).map((n) => ({ ...n, icon: navIcon(n.icon) }))];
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
