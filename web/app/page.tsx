"use client";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { Header } from "@/components/shell/Header";
import { Floating } from "@/components/shell/Floating";
import { HelpSheet } from "@/components/shell/Help";
import { LiaisonDrawer } from "@/components/shell/LiaisonDrawer";
import { WorkPanel } from "@/components/shell/Panel";
import { MobileNav, Sidebar } from "@/components/shell/Sidebar";
import { PageSkeleton, ShellSkeleton } from "@/components/skeleton";
import { Button, Icon, IconTile, PageMark } from "@/components/ui";
import { Views } from "@/components/views";
import { api, ApiError, TOKEN_KEY } from "@/lib/api";
import { useDevice } from "@/lib/device";
import { clock } from "@/lib/format";
import { slotOf } from "@/lib/layout";
import { hueVar, navIcon, viewHue } from "@/lib/roles";
import { HealProvider, useHeal } from "@/lib/store";
import type { Me } from "@/lib/types";

export default function Page() {
  const router = useRouter();
  const [user, setUser] = useState<Me | null>(null);
  const [down, setDown] = useState<string | null>(null);
  const [tries, setTries] = useState(0);

  useEffect(() => {
    let token: string | null = null;
    try { token = localStorage.getItem(TOKEN_KEY); } catch {}
    if (!token) { router.replace("/login"); return; }
    api<Me>("/api/auth/me").then((me) => (me.work_type ? setUser(me) : router.replace("/login")))
      // api() already sends a 401 to sign-in. Anything else is the server or the network, so say so
      // instead of signing the person out over one bad answer.
      .catch((e: unknown) => { if (e instanceof ApiError && e.status === 401) router.replace("/login"); else setDown((e as Error).message); });
  }, [router, tries]);

  if (down) {
    return (
      <div className="grid h-dvh place-items-center px-6">
        <div className="max-w-md text-center">
          <IconTile icon="cloud_off" size={56} color="var(--c-red)" className="mx-auto" />
          <h1 className="mt-4 text-heading font-semibold">Can’t reach the HEAL server</h1>
          <p className="mt-1 text-muted">You are still signed in. Nothing has been lost.</p>
          <details className="mt-4 text-left">
            <summary className="cursor-pointer text-center text-caption text-muted">Technical details</summary>
            <p className="mt-2 rounded-lg bg-well px-3 py-2 font-mono text-caption break-words text-muted">{down}</p>
          </details>
          <Button variant="primary" icon="refresh" className="mt-5" onClick={() => { setDown(null); setTries((t) => t + 1); }}>Try again</Button>
        </div>
      </div>
    );
  }
  if (!user?.work_type) return <ShellSkeleton />;
  return (
    <HealProvider key={user.work_type} user={user} role={user.work_type}>
      <Shell />
    </HealProvider>
  );
}

function Shell() {
  const { status, manifest, layout, view, togglePanel } = useHeal();
  const device = useDevice();
  const docked = device === "desktop";
  // Opening a patient moves in, leaving one moves back out; every other page change is level.
  const from = useRef({ view, way: "" });
  if (from.current.view !== view) from.current = { view, way: view === "patient" ? "page-in" : from.current.view === "patient" ? "page-back" : "" };
  const { slots } = layout;
  // The page's own icon and colour, the same as on its menu row (PageHeader in components/ui.tsx draws it).
  const row = manifest?.manifest.nav.find((n) => n.id === view);
  const icon = view === "notifications" ? "notifications" : row ? navIcon(row.icon) : null;
  const mark = useMemo(() => (icon && icon !== "smart_toy" ? { icon, hue: hueVar(viewHue(view)) } : null), [icon, view]);
  // Desktop: each slot holds at most one docked panel (see lib/layout.ts). Phone and tablet: the navigation stays
  // where it is (a rail on tablets, the tab bar on phones), and Chat and the jobs panel slide over the page.
  const side = (slot: "left" | "right") => {
    const p = slots[slot];
    if (p === "nav") return <Sidebar key="nav" side={slot} />;
    if (!docked) return null;
    if (p === "liaison") return <LiaisonDrawer key="liaison" side={slot} />;
    if (p === "work") return <WorkPanel key="work" placement={slot} />;
    return null;
  };
  // A tablet keeps a panel docked at the bottom: it spans the width, so it never squeezes the page sideways.
  const dockBottom = docked || device === "tablet";
  const bottom = !dockBottom ? null : slots.bottom === "liaison" ? <LiaisonDrawer key="liaison-b" side="bottom" />
    : slots.bottom === "work" ? <WorkPanel key="work-b" placement="bottom" /> : null;
  const over = (p: "liaison" | "work") => {
    const at = slotOf(layout, p);
    if (docked || !at || (at === "bottom" && dockBottom)) return null;
    return (
      <Floating key={`f-${p}`} side={at} device={device} full={p === "liaison"} label={p === "liaison" ? "Chat" : "Jobs panel"} onClose={() => togglePanel(p)}>
        {p === "liaison" ? <LiaisonDrawer side={at} floating /> : <WorkPanel placement={at} floating />}
      </Floating>
    );
  };
  return (
    <div className="frame-fill relative isolate flex h-dvh flex-col">
      <span aria-hidden className="aurora"><i /><i /><i /></span>
      <a href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-[100] focus:rounded-[10px] focus:bg-primary focus:px-4 focus:py-2.5 focus:text-title focus:font-semibold focus:text-on-primary">
        Skip to the main screen
      </a>
      <Header />
      <div className="flex min-h-0 flex-1">
        {side("left")}
        <div className="page-wash relative flex min-w-0 flex-1 flex-col overflow-hidden rounded-t-[18px] md:rounded-tl-[22px] md:rounded-tr-none">
          <ViewingAs />
          <NotUpdating />
          <main id="main" className="min-h-0 min-w-0 flex-1 overflow-y-auto scrollbar-thin">
            <div key={view} className={`page-enter ${from.current.way} @container/page mx-auto max-w-[1440px] px-4 pt-5 pb-[calc(6rem+env(safe-area-inset-bottom))] md:px-6 md:pt-6 md:pb-24 xl:px-8 xl:pt-7`}>
              {status === "error" ? <Offline /> : status === "loading" || !manifest ? <PageSkeleton view={view} /> : <PageMark.Provider value={mark}><Views /></PageMark.Provider>}
            </div>
          </main>
          {bottom}
        </div>
        {side("right")}
      </div>
      {over("work")}
      {over("liaison")}
      <MobileNav />
      <HelpSheet />
    </div>
  );
}

/** When the administrator has opened another role's workspace, a thin bar says so and leads back. */
function ViewingAs() {
  const { user, role, manifest, switchWorkType } = useHeal();
  if (user.role !== "admin" || role === "admin") return null;
  return (
    <div className="flex items-center justify-center gap-3 border-b border-line/70 bg-primary-soft px-4 py-1.5 text-body">
      <span className="text-ink-2">Administrator, working as <span className="font-semibold text-ink">{manifest?.display_name ?? role}</span></span>
      <button onClick={() => switchWorkType("admin")} className="fx-soft rounded-full px-2.5 py-0.5 font-semibold text-primary hover:bg-primary/10">Back to admin</button>
    </div>
  );
}

/**
 * The page keeps the last good snapshot when a refresh fails, so this bar is what says the figures are old.
 * It is not quiet. Kidney function, allergies and gene results are what every medicine on screen is checked
 * against, and a clinician reading a stale one has no way to tell from the value itself. Until each affected
 * value is marked where it sits, the honest thing is to say plainly, once, that nothing on screen can be
 * trusted as current — not to mention it in a thin strip the eye has already learned to skip.
 */
function NotUpdating() {
  const { status, error, updatedAt, reload } = useHeal();
  const [busy, setBusy] = useState(false);
  if (status !== "ready" || !error) return null;
  return (
    <div role="alert" className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 border-b-2 border-t2-line bg-t2-bg px-4 py-2 text-body font-medium text-t2">
      <Icon name="sync_problem" size={17} className="shrink-0" />
      <span>
        <strong className="font-semibold">Not updating{updatedAt ? ` since ${clock(new Date(updatedAt).toISOString())}` : ""}.</strong>{" "}
        Results may be out of date. Check the record before you sign.
      </span>
      <button
        onClick={async () => { setBusy(true); await reload(); setBusy(false); }}
        disabled={busy}
        className="fx-soft rounded-full px-2.5 py-0.5 font-semibold underline underline-offset-2 hover:bg-t2/10 disabled:opacity-60"
      >
        {busy ? "Trying…" : "Try again"}
      </button>
    </div>
  );
}

function Offline() {
  const { reload, error } = useHeal();
  const [busy, setBusy] = useState(false);
  return (
    <div className="mx-auto mt-16 max-w-md text-center">
      <IconTile icon="cloud_off" size={56} color="var(--c-red)" className="mx-auto" />
      <h1 className="mt-4 text-heading font-semibold">Can’t reach the HEAL server</h1>
      <p className="mt-1 text-muted">
        Nothing is lost. Retrying every 15 seconds.
      </p>
      {error && (
        <details className="mt-4 text-left">
          <summary className="cursor-pointer text-center text-caption text-muted">Technical details</summary>
          <p className="mt-2 rounded-lg bg-well px-3 py-2 font-mono text-caption break-words text-muted">{error}</p>
        </details>
      )}
      <Button variant="primary" icon="refresh" className="mt-5" disabled={busy} onClick={async () => { setBusy(true); await reload(); setBusy(false); }}>
        {busy ? "Retrying…" : "Retry now"}
      </Button>
    </div>
  );
}
