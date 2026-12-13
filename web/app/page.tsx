"use client";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Header, Logo } from "@/components/shell/Header";
import { Floating } from "@/components/shell/Floating";
import { HelpSheet } from "@/components/shell/Help";
import { LiaisonDrawer } from "@/components/shell/LiaisonDrawer";
import { WorkPanel } from "@/components/shell/Panel";
import { MobileNav, Sidebar } from "@/components/shell/Sidebar";
import { Button, IconTile, Skeleton } from "@/components/ui";
import { Views } from "@/components/views";
import { api, TOKEN_KEY } from "@/lib/api";
import { useDevice } from "@/lib/device";
import { slotOf } from "@/lib/layout";
import { HealProvider, useHeal } from "@/lib/store";
import type { Me } from "@/lib/types";

export default function Page() {
  const router = useRouter();
  const [user, setUser] = useState<Me | null>(null);

  useEffect(() => {
    let token: string | null = null;
    try { token = localStorage.getItem(TOKEN_KEY); } catch {}
    if (!token) { router.replace("/login"); return; }
    api<Me>("/api/auth/me").then((me) => (me.work_type ? setUser(me) : router.replace("/login"))).catch(() => router.replace("/login"));
  }, [router]);

  if (!user?.work_type) return <div className="grid h-dvh place-items-center"><span className="animate-shimmer"><Logo /></span></div>;
  return (
    <HealProvider key={user.work_type} user={user} role={user.work_type}>
      <Shell />
    </HealProvider>
  );
}

function Shell() {
  const { status, layout, view, togglePanel } = useHeal();
  const device = useDevice();
  const docked = device === "desktop";
  const { slots } = layout;
  // Desktop: each slot holds at most one docked panel (see lib/layout.ts). Phone and tablet: the navigation stays
  // where it is (a rail on tablets, the tab bar on phones), and Liaison and the jobs panel slide over the page.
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
      <Floating key={`f-${p}`} side={at} device={device} full={p === "liaison"} label={p === "liaison" ? "Liaison chat" : "Jobs panel"} onClose={() => togglePanel(p)}>
        {p === "liaison" ? <LiaisonDrawer side={at} floating /> : <WorkPanel placement={at} floating />}
      </Floating>
    );
  };
  return (
    <div className="flex h-dvh flex-col">
      <Header />
      <div className="flex min-h-0 flex-1">
        {side("left")}
        <div className="relative flex min-w-0 flex-1 flex-col">
          <ViewingAs />
          <main id="main" className="min-h-0 min-w-0 flex-1 overflow-y-auto scrollbar-thin">
            <div key={view} className="page-enter @container/page mx-auto max-w-[1440px] px-4 pt-5 pb-[calc(6rem+env(safe-area-inset-bottom))] md:px-6 md:pt-6 md:pb-24 xl:px-8 xl:pt-7">
              {status === "loading" ? <Loading /> : status === "error" ? <Offline /> : <Views />}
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
    <div className="flex items-center justify-center gap-3 border-b border-line/70 bg-primary-soft px-4 py-1.5 text-[12.5px]">
      <span className="text-ink-2">Administrator, working as <span className="font-semibold text-ink">{manifest?.display_name ?? role}</span></span>
      <button onClick={() => switchWorkType("admin")} className="fx-soft rounded-full px-2.5 py-0.5 font-semibold text-primary hover:bg-primary/10">Back to admin</button>
    </div>
  );
}

function Loading() {
  return (
    <div aria-busy className="space-y-6">
      <div className="space-y-2"><Skeleton className="h-3 w-24" /><Skeleton className="h-7 w-72" /></div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-24 rounded-card" />)}</div>
      <div className="space-y-2 rounded-card bg-surface p-4">
        {[0, 1, 2, 3, 4, 5].map((i) => <Skeleton key={i} className="h-10" />)}
      </div>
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
        Agents are paused and nothing is lost. HEAL retries every 15 seconds.
      </p>
      {error && <p className="mt-3 rounded-lg bg-well px-3 py-2 font-mono text-[12px] text-muted">{error}</p>}
      <Button variant="primary" icon="refresh" className="mt-5" disabled={busy} onClick={async () => { setBusy(true); await reload(); setBusy(false); }}>
        {busy ? "Retrying…" : "Retry now"}
      </Button>
    </div>
  );
}
