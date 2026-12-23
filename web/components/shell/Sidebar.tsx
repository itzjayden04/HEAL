"use client";
import { Mascot } from "../buddy";
import { useState } from "react";
import { navIcon } from "@/lib/roles";
import { useHeal } from "@/lib/store";
import { Sheet } from "../overlay";
import { cx, Icon, IconTile } from "../ui";
import { openHelp } from "./Help";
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

function NavItem({ icon, label, active, count, onClick, urgent, wide = false }: {
  icon: string; label: string; active: boolean; count?: number; onClick: () => void; urgent?: boolean; wide?: boolean;
}) {
  // Agent pages wear the mascot instead of a glyph.
  const glyph = icon === "smart_toy" ? <Mascot size={28} still /> : <IconTile icon={icon} size={28} />;
  return (
    <button
      onClick={onClick}
      title={label}
      aria-current={active ? "page" : undefined}
      className={cx(
        "fx-nav group relative flex w-full items-center gap-3 rounded-[11px] px-2 text-left text-body", wide ? "h-12" : "h-10 coarse:h-12",
        active ? "bg-primary/12 font-semibold text-ink" : "text-ink-2 hover:bg-ink/[0.05] hover:text-ink",
      )}
    >
      <span className="fx-glyph">{glyph}</span>
      <span className={cx("flex-1 truncate", !wide && "hidden lg:block")}>{label}</span>
      {!!count && (
        <span className={cx("h-5 min-w-5 place-items-center rounded-full px-1.5 text-[11px] font-bold tnum", wide ? "grid" : "hidden lg:grid",
          urgent ? "bg-sys-orange text-white" : "bg-well text-muted")}>{count}</span>
      )}
      {!!count && urgent && !wide && <span className="absolute top-1.5 left-7 h-2 w-2 rounded-full bg-sys-orange ring-2 ring-surface lg:hidden" />}
    </button>
  );
}

// Headings over the menu. The order inside each group is the server's (role_nav in api/app/hospital.py); a page that is
// in no group is the role's own work, with Approvals last.
const GROUPS: [string, Set<string>][] = [
  ["Coordinate", new Set(["tasks", "beds", "handover", "patients", "agent", "requests"])],
  ["Reference", new Set(["knowledge", "formulary"])],
  ["Trace", new Set(["governance", "activity", "audit"])],
];
const GROUPED = new Set(GROUPS.flatMap(([, ids]) => [...ids]));

function Group({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="pt-3 first:pt-0">
      <p className="hidden px-2 pb-1 text-[10.5px] font-semibold uppercase tracking-[0.07em] text-faint lg:block">{label}</p>
      <span aria-hidden className="mx-2 mb-1.5 block h-px bg-line lg:hidden" />
      <div className="space-y-0.5">{children}</div>
    </div>
  );
}

export function Sidebar({ side = "left" }: { side?: "left" | "right" }) {
  const { manifest, view, go } = useHeal();
  const counts = useCounts();
  const unread = useInboxCount();
  const nav = manifest?.manifest.nav ?? [];
  const item = (n: { id: string; label: string; icon: string }) => (
    <NavItem key={n.id} icon={navIcon(n.icon)} label={n.label} active={view === n.id} count={counts[n.id]} urgent={n.id === "approvals"} onClick={() => go(n.id)} />
  );

  return (
    <aside className={cx("hidden w-[68px] shrink-0 flex-col border-line/70 bg-surface/60 md:flex lg:w-60", side === "left" ? "border-r slide-from-left" : "border-l slide-from-right")}>
      <p className="hidden h-11 shrink-0 items-end truncate px-5 pb-2 text-[11px] font-semibold uppercase tracking-[0.06em] text-faint lg:flex">{manifest?.display_name ?? "Workspace"}</p>
      <nav className="flex-1 overflow-y-auto px-3 pt-3 pb-3 scrollbar-thin lg:pt-0">
        <div className="stagger">
          <Group label="Work">
            <NavItem icon="home" label="Overview" active={view === "home"} onClick={() => go("home")} />
            <NavItem icon="notifications" label="Notifications" active={view === "notifications"} count={unread} urgent onClick={() => go("notifications")} />
            {nav.filter((n) => !GROUPED.has(n.id)).map(item)}
          </Group>
          {GROUPS.map(([label, ids]) => nav.some((n) => ids.has(n.id)) && <Group key={label} label={label}>{nav.filter((n) => ids.has(n.id)).map(item)}</Group>)}
        </div>
      </nav>
    </aside>
  );
}

/** Phone tab bar: Overview, Inbox, the role's first two pages and More. More opens every other page of the
 *  workspace, My agent and the jobs panel, so nothing on the desktop sidebar is out of reach on a phone. */
export function MobileNav() {
  const { manifest, view, go, togglePanel } = useHeal();
  const [more, setMore] = useState(false);
  const counts: Record<string, number> = { ...useCounts(), notifications: useInboxCount() };
  const nav = (manifest?.manifest.nav ?? []).map((n) => ({ ...n, icon: navIcon(n.icon) }));
  const items = [{ id: "home", label: "Overview", icon: "home" }, { id: "notifications", label: "Inbox", icon: "notifications" }, ...nav.slice(0, 2)];
  const rest = nav.slice(2);
  const inMore = rest.some((n) => n.id === view);
  const open = (id: string) => { setMore(false); go(id); };
  const tab = (id: string, label: string, icon: string, active: boolean, dot: boolean, onClick: () => void) => (
    <button key={id} onClick={onClick} aria-current={active ? "page" : undefined}
      className={cx("fx-toggle relative flex min-h-[52px] flex-1 flex-col items-center justify-center gap-0.5 py-1.5 text-[10.5px]", active ? "text-primary" : "text-muted")}>
      {icon === "smart_toy" ? <Mascot size={24} still /> : <Icon name={icon} size={22} fill={active} />}
      <span className="max-w-[72px] truncate">{label}</span>
      {dot && <span className="absolute top-1.5 right-[calc(50%-16px)] h-2 w-2 rounded-full bg-sys-orange ring-2 ring-canvas" />}
    </button>
  );
  return (
    <>
      <nav aria-label="Workspace" className="glass-bar fixed inset-x-0 bottom-0 z-30 flex border-t border-line/70 pb-[env(safe-area-inset-bottom)] md:hidden">
        {items.map((n) => tab(n.id, n.label, n.icon, view === n.id, !!counts[n.id], () => go(n.id)))}
        {tab("more", "More", "menu", inMore || more, rest.some((n) => counts[n.id]), () => setMore(true))}
      </nav>
      <Sheet open={more} onClose={() => setMore(false)} title={manifest?.display_name ?? "Workspace"}>
        <div className="space-y-0.5">
          {rest.map((n) => <NavItem key={n.id} icon={n.icon} label={n.label} active={view === n.id} count={counts[n.id]} urgent={n.id === "approvals"} onClick={() => open(n.id)} wide />)}
        </div>
        <div className="mt-3 space-y-0.5 border-t border-line/70 pt-3">
          <NavItem icon="inbox" label="Team jobs and documents to sign" active={false} onClick={() => { setMore(false); togglePanel("work"); }} wide />
          <NavItem icon="help" label="Help and glossary" active={false} onClick={() => { setMore(false); openHelp(); }} wide />
        </div>
      </Sheet>
    </>
  );
}
