"use client";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Header, Logo } from "@/components/shell/Header";
import { LiaisonDrawer } from "@/components/shell/LiaisonDrawer";
import { MobileNav, Sidebar } from "@/components/shell/Sidebar";
import { Button, Icon, Skeleton } from "@/components/ui";
import { Views } from "@/components/views";
import { HealProvider, ROLE_KEY, useHeal } from "@/lib/store";

export default function Page() {
  const router = useRouter();
  const [role, setRole] = useState<string | null>(null);

  useEffect(() => {
    let saved: string | null = null;
    try { saved = localStorage.getItem(ROLE_KEY); } catch {}
    if (saved) setRole(saved);
    else router.replace("/login");
  }, [router]);

  if (!role) return <div className="grid h-screen place-items-center"><Logo /></div>;
  return (
    <HealProvider role={role}>
      <Shell />
    </HealProvider>
  );
}

function Shell() {
  const { status } = useHeal();
  return (
    <div className="flex h-dvh flex-col">
      <Header />
      <div className="flex min-h-0 flex-1">
        <Sidebar />
        <main id="main" className="min-w-0 flex-1 overflow-y-auto scrollbar-thin">
          <div className="mx-auto max-w-[1440px] px-4 pt-6 pb-24 md:px-8 md:pt-8">
            {status === "loading" ? <Loading /> : status === "error" ? <Offline /> : <Views />}
          </div>
        </main>
        <LiaisonDrawer />
      </div>
      <MobileNav />
    </div>
  );
}

function Loading() {
  return (
    <div aria-busy className="space-y-6">
      <div className="space-y-2"><Skeleton className="h-3 w-24" /><Skeleton className="h-7 w-72" /></div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-24 rounded-xl" />)}</div>
      <div className="space-y-2 rounded-xl border border-line bg-surface p-4">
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
      <div className="mx-auto grid h-14 w-14 place-items-center rounded-full bg-critical-bg text-critical">
        <Icon name="cloud_off" size={28} />
      </div>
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
