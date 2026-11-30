"use client";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Header, Logo } from "@/components/shell/Header";
import { HelpSheet } from "@/components/shell/Help";
import { LiaisonDrawer } from "@/components/shell/LiaisonDrawer";
import { WorkPanel } from "@/components/shell/Panel";
import { MobileNav, Sidebar } from "@/components/shell/Sidebar";
import { Button, Icon, IconTile, Skeleton } from "@/components/ui";
import { Views } from "@/components/views";
import { api, TOKEN_KEY } from "@/lib/api";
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
  const { slots } = layout;
  // Each slot holds at most one panel (see lib/layout.ts), so there is never a pile-up on one side.
  const side = (slot: "left" | "right") => {
    const p = slots[slot];
    if (p === "nav") return <Sidebar key="nav" side={slot} />;
    if (p === "liaison") return <LiaisonDrawer key="liaison" side={slot} />;
    if (p === "work") return <WorkPanel key="work" placement={slot} />;
    return null;
  };
  const bottom = slots.bottom === "liaison" ? <LiaisonDrawer key="liaison-b" side="bottom" />
    : slots.bottom === "work" ? <WorkPanel key="work-b" placement="bottom" /> : null;
  const navHidden = slots.left !== "nav" && slots.right !== "nav";
  return (
    <div className="flex h-dvh flex-col">
      <Header />
      <div className="flex min-h-0 flex-1">
        {navHidden && (
          // A slim rail keeps the way back in view without covering the page.
          <div className="hidden w-11 shrink-0 flex-col items-center border-r border-line/70 bg-surface/60 pt-2.5 slide-from-left md:flex">
            <button onClick={() => togglePanel("nav")} aria-label="Show navigation" title="Show navigation (Ctrl+B)"
              className="fx-icon grid h-8 w-8 place-items-center rounded-full text-muted hover:bg-well hover:text-ink">
              <Icon name="left_panel_open" size={18} />
            </button>
          </div>
        )}
        {side("left")}
        <div className="relative flex min-w-0 flex-1 flex-col">
          <main id="main" className="min-h-0 min-w-0 flex-1 overflow-y-auto scrollbar-thin">
            <div key={view} className="page-enter mx-auto max-w-[1440px] px-4 pt-5 pb-24 md:px-8 md:pt-7">
              {status === "loading" ? <Loading /> : status === "error" ? <Offline /> : <Views />}
            </div>
          </main>
          {bottom}
        </div>
        {side("right")}
      </div>
      <MobileNav />
      <HelpSheet />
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
