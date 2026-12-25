"use client";
import { Mascot } from "../buddy";
import { useState } from "react";
import { hueVar, navIcon, viewHue } from "@/lib/roles";
import { useHeal } from "@/lib/store";
import { Bump, Glide } from "../motion";
import { Sheet } from "../overlay";
import { cx, HueTile, Icon } from "../ui";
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
    // Only orders the pharmacist still has to check, the same rule as shell/focus.ts and the Verify page.
    // Counting every approved order meant the badge never went down, however much work was done.
    verify: approvals.filter((a) => a.action === "medication_order" && a.status === "approved" && !a.payload?.verified_by).length,
    arrivals: encounters.filter((e) => e.department === "ed" && e.status === "waiting").length,
  } as Record<string, number>;
}

function NavItem({ id = "", icon, label, active, count, onClick, urgent, wide = false }: {
  id?: string; icon: string; label: string; active: boolean; count?: number; onClick: () => void; urgent?: boolean; wide?: boolean;
}) {
  // Agent pages wear the mascot instead of a glyph. Every other page has its own cool colour, the same one beside its
  // title. Never red, amber or green: a permanently red Notifications tile taught people to ignore red.
  const glyph = icon === "smart_toy" ? <Mascot size={28} still /> : <HueTile icon={icon} hue={hueVar(viewHue(id))} size={28} active={active} />;
  return (
    <button
      onClick={onClick}
      title={label}
      aria-current={active ? "page" : undefined}
      className={cx(
        "fx-nav group relative flex w-full items-center gap-3 rounded-[11px] px-2 text-left text-body", wide ? "h-12" : "h-10 coarse:h-12",
        active ? "font-semibold text-ink" : "text-ink-2 hover:bg-ink/[0.05] hover:text-ink",
      )}
    >
      {active && <Glide className="inset-0 rounded-[11px] bg-primary/12" />}
      <span className="fx-glyph">{glyph}</span>
      <span className={cx("flex-1 truncate", !wide && "hidden wide:block")}>{label}</span>
      {!!count && (
        <Bump on={count}><span className={cx("h-5 min-w-5 place-items-center rounded-full px-1.5 text-caption font-bold tnum", wide ? "grid" : "hidden wide:grid",
          urgent ? "bg-sys-orange text-black" : active ? "bg-ink/12 text-ink" : "bg-well text-muted")}>{count}</span></Bump>
      )}
      {!!count && urgent && !wide && <span className="absolute top-1.5 left-7 h-2 w-2 rounded-full bg-sys-orange ring-2 ring-surface wide:hidden" />}
    </button>
  );
}

// Headings over the menu. The order inside each group is the server's (role_nav in api/app/hospital.py); a page that is
// in no group is the role's own work, with Approvals last.
// Two groups, not four. Twelve items under four headings makes the reader choose a category before they choose a
// page, and "Coordinate" versus "Work" is a distinction only the people who built it can draw. What is left is the
// one split that holds: the pages you act on, then the pages you look things up in. The first needs no heading.
const GROUPS: [string, Set<string>][] = [
  ["Reference", new Set(["knowledge", "formulary", "governance", "activity", "audit"])],
];
const GROUPED = new Set(GROUPS.flatMap(([, ids]) => [...ids]));

// A dot on the phone bar means "someone is waiting on you". Any other non-zero count is just a number, and a
// tab that is always dotted stops being a signal. The sign-off queue is the exception: there the number IS the
// work, so that tab carries its count (see MobileNav).
const DOTTED = new Set(["approvals", "notifications", "triage"]);

/** The sign-off queue. Pinned to the phone tab bar by this id, never by its position in the role's menu. */
const SIGN_OFF = "approvals";

/**
 * One name per destination, applied to the sidebar and the phone tab bar.
 * The server's menu labels had drifted from the page titles, and below 768px the sidebar and the tab bar are both
 * on screen, so one place called the same page two things:
 *   approvals     the thing is a sign-off, the action is Sign. "Approvals" / "Approve" are gone.
 *   notifications the page calls itself Inbox and the tab bar already said Inbox; the sidebar said Notifications.
 *   activity      the hospital-wide record of what happened. "Log".
 *   requests      what you asked Chat to do. "Activity".
 */
const LABEL: Record<string, string> = {
  approvals: "Sign-offs",
  notifications: "Inbox",
  activity: "Log",
  requests: "Activity",
};
const labelFor = (id: string, fallback: string) => LABEL[id] ?? fallback;

function Group({ label, children }: { label?: string; children: React.ReactNode }) {
  return (
    <div className="pt-3 first:pt-0">
      {label && <p className="hidden px-2 pb-1 text-caption font-semibold uppercase tracking-[0.07em] text-faint wide:block">{label}</p>}
      {label && <span aria-hidden className="mx-2 mb-1.5 block h-px bg-line wide:hidden" />}
      <div className="space-y-0.5">{children}</div>
    </div>
  );
}

export function Sidebar({ side = "left" }: { side?: "left" | "right" }) {
  const { manifest, view, go } = useHeal();
  const counts = useCounts();
  const unread = useInboxCount();
  const nav = manifest?.manifest.nav ?? [];
  // An open patient (#patient/5) keeps the Patients item lit, so the menu still says where you are.
  const here = (id: string) => view === id || (view === "patient" && id === "patients");
  const item = (n: { id: string; label: string; icon: string }) => (
    <NavItem key={n.id} id={n.id} icon={navIcon(n.icon)} label={labelFor(n.id, n.label)} active={here(n.id)} count={counts[n.id]} urgent={n.id === SIGN_OFF} onClick={() => go(n.id)} />
  );

  return (
    <aside className={cx("hidden w-[68px] shrink-0 flex-col transition-[width] duration-300 ease-out md:flex wide:w-60 tint", side === "left" ? "slide-from-left" : "slide-from-right")}>
      <p className="hidden h-11 shrink-0 items-end truncate px-5 pb-2 text-caption font-semibold uppercase tracking-[0.06em] text-faint wide:flex">{manifest?.display_name ?? "Workspace"}</p>
      <nav className="flex-1 overflow-y-auto px-3 pt-3 pb-3 scrollbar-thin wide:pt-0">
        <div data-glide className="isolate">
          <Group>
            <NavItem id="home" icon="home" label="Overview" active={view === "home"} onClick={() => go("home")} />
            <NavItem id="notifications" icon="notifications" label={LABEL.notifications} active={view === "notifications"} count={unread} urgent onClick={() => go("notifications")} />
            {nav.filter((n) => !GROUPED.has(n.id)).map(item)}
          </Group>
          {GROUPS.map(([label, ids]) => nav.some((n) => ids.has(n.id)) && <Group key={label} label={label}>{nav.filter((n) => ids.has(n.id)).map(item)}</Group>)}
        </div>
      </nav>
    </aside>
  );
}

/** Phone tab bar: Overview, Inbox, the role's own first page, Sign-offs and More. More opens every other page of
 *  the workspace, My agent and the jobs panel, so nothing on the desktop sidebar is out of reach on a phone. */
export function MobileNav() {
  const { manifest, view, go, togglePanel } = useHeal();
  const [more, setMore] = useState(false);
  const counts: Record<string, number> = { ...useCounts(), notifications: useInboxCount() };
  const nav = (manifest?.manifest.nav ?? []).map((n) => ({ ...n, icon: navIcon(n.icon), label: labelFor(n.id, n.label) }));
  // The sign-off queue is pinned by id. The bar used to take the role's first two menu items by position, so
  // whichever role happened to list sign-offs third lost it behind More — and the roles that sign medicines are
  // exactly the ones that listed it third. The role's second own page goes into More instead: it is a board you
  // read, and a pending signature is work nobody else can do for you.
  const signOff = nav.find((n) => n.id === SIGN_OFF);
  const own = nav.filter((n) => n.id !== SIGN_OFF);
  const items = [
    { id: "home", label: "Overview", icon: "home" },
    { id: "notifications", label: LABEL.notifications, icon: "notifications" },
    ...own.slice(0, signOff ? 1 : 2),
    ...(signOff ? [signOff] : []),
  ];
  const onBar = new Set(items.map((n) => n.id));
  const rest = nav.filter((n) => !onBar.has(n.id));
  const inMore = rest.some((n) => n.id === view);
  const open = (id: string) => { setMore(false); go(id); };
  const tab = (id: string, label: string, icon: string, active: boolean, dot: boolean, onClick: () => void, count?: number) => (
    <button key={id} onClick={onClick} aria-current={active ? "page" : undefined}
      aria-label={count ? `${label}, ${count} waiting` : undefined}
      className={cx("fx-toggle relative flex min-h-[52px] flex-1 flex-col items-center justify-center gap-0.5 py-1.5 text-caption", active ? "text-primary" : "text-muted")}>
      {active && <Glide className="inset-x-0 top-1 mx-auto h-[26px] w-12 rounded-full bg-primary/12" />}
      {icon === "smart_toy" ? <Mascot size={24} still /> : <Icon name={icon} size={22} fill={active} />}
      <span className="max-w-[72px] truncate">{label}</span>
      {/* The sign-off tab carries its number: that count is how many signatures a person still owes. Everywhere
          else a dot is enough — a bar of competing numbers is read as decoration. */}
      {count ? (
        <span className="absolute top-0.5 left-[calc(50%+4px)] grid h-[18px] min-w-[18px] place-items-center rounded-full bg-sys-orange px-1 text-caption font-bold text-black tnum ring-2 ring-canvas">{count}</span>
      ) : dot ? <span className="absolute top-1.5 right-[calc(50%-16px)] h-2 w-2 rounded-full bg-sys-orange ring-2 ring-canvas" /> : null}
    </button>
  );
  return (
    <>
      <nav aria-label="Workspace" data-glide className="tint frame-fill isolate fixed inset-x-0 bottom-0 z-30 flex pb-[env(safe-area-inset-bottom)] md:hidden">
        {items.map((n) => tab(n.id, n.id === "appointments" ? "Clinic" : n.label, n.icon, view === n.id || (view === "patient" && n.id === "patients"),
          DOTTED.has(n.id) && !!counts[n.id], () => go(n.id), n.id === SIGN_OFF ? counts[n.id] : undefined))}
        {tab("more", "More", "menu", inMore || more, rest.some((n) => DOTTED.has(n.id) && counts[n.id]), () => setMore(true))}
      </nav>
      <Sheet open={more} onClose={() => setMore(false)} title={manifest?.display_name ?? "Workspace"}>
        <div className="space-y-0.5">
          {rest.map((n) => <NavItem key={n.id} id={n.id} icon={n.icon} label={n.label} active={view === n.id} count={counts[n.id]} urgent={n.id === SIGN_OFF} onClick={() => open(n.id)} wide />)}
        </div>
        <div className="mt-3 space-y-0.5 border-t border-line/70 pt-3">
          <NavItem icon="inbox" label="Team jobs and documents to sign" active={false} onClick={() => { setMore(false); togglePanel("work"); }} wide />
          <NavItem icon="help" label="Help and glossary" active={false} onClick={() => { setMore(false); openHelp(); }} wide />
        </div>
      </Sheet>
    </>
  );
}
