"use client";
import { useCallback, useEffect, useState } from "react";
import { Sidebar } from "@/components/Sidebar";
import { TopBar } from "@/components/TopBar";
import { Panel } from "@/components/panels/registry";
import { ErrorNote } from "@/components/ui";
import { api } from "@/lib/api";
import type { Agent, Approval, Manifest, ManifestSummary } from "@/lib/types";

const ROLE_KEY = "heal.role";

export default function Shell() {
  const [roles, setRoles] = useState<ManifestSummary[]>([]);
  const [role, setRole] = useState<string | null>(null);
  const [manifest, setManifest] = useState<Manifest | null>(null);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [view, setView] = useState("home");
  const [pending, setPending] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  // Load the role list and agents once; remember the last role on this browser.
  useEffect(() => {
    Promise.all([api<ManifestSummary[]>("/api/manifests"), api<Agent[]>("/api/agents")])
      .then(([r, a]) => {
        setRoles(r);
        setAgents(a);
        let saved: string | null = null;
        try { saved = localStorage.getItem(ROLE_KEY); } catch {}
        setRole(r.find((x) => x.role === saved)?.role ?? r[0]?.role ?? null);
      })
      .catch((e) => setError(e.message));
  }, []);

  const refreshCounts = useCallback(() => {
    if (!role) return;
    api<Approval[]>(`/api/approvals?status=pending&role=${role}`).then((a) => setPending(a.length)).catch(() => {});
    setTick((t) => t + 1);
  }, [role]);

  useEffect(() => {
    if (!role) return;
    try { localStorage.setItem(ROLE_KEY, role); } catch {}
    setView("home");
    api<Manifest>(`/api/manifests/${role}`).then(setManifest).catch((e) => setError(e.message));
    refreshCounts();
  }, [role, refreshCounts]);

  const panels = view === "home" ? manifest?.manifest.home_panels ?? [] : [view === "tasks" ? "task-inbox" : view];

  return (
    <div className="flex h-screen flex-col">
      <TopBar roles={roles} role={role} onRoleChange={setRole} pendingApprovals={pending} />
      <div className="flex min-h-0 flex-1">
        <Sidebar manifest={manifest} agents={agents} active={view} onNavigate={setView} />
        <main className="min-w-0 flex-1 overflow-y-auto p-6">
          {error && <ErrorNote error={`${error}. Is the API running? See README.`} />}
          {manifest && (
            <>
              <div className="mb-4">
                <p className="text-xs uppercase tracking-wide text-muted">{manifest.department}</p>
                <h1 className="text-xl font-semibold">
                  {view === "home" ? `${manifest.display_name} home` : manifest.manifest.nav.find((n) => n.id === view)?.label}
                </h1>
              </div>
              <div key={`${role}-${view}-${tick}`} className="grid gap-4 xl:grid-cols-2">
                {panels.map((p) => <Panel key={p} id={p} role={role!} refresh={refreshCounts} />)}
              </div>
            </>
          )}
        </main>
        <aside className="hidden w-80 shrink-0 border-l border-line bg-surface p-4 lg:block">
          <h2 className="text-sm font-semibold">Liaison</h2>
          <p className="mt-1 text-xs text-muted">Coordinates hand-offs between departments. Clinical decisions always need a human.</p>
          <div className="mt-4 rounded-md bg-canvas p-3 text-sm text-muted">Liaison chat arrives on day 2.</div>
        </aside>
      </div>
    </div>
  );
}
