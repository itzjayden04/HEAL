"use client";
// One shared snapshot of the hospital for every screen, refreshed after each action and every 15 seconds.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { api, post, TOKEN_KEY, VIEW_AS_KEY } from "./api";
import { type Layout, type PanelId, place, shown, type Slot, toggle, toggleSlot, useLayout, withPreset } from "./layout";
import { toast } from "./toast";
import { ROLE_ICON, ROLE_LABEL, type Persona } from "./roles";
import type { Agent, Approval, Bed, Encounter, Manifest, Me, Patient, Task } from "./types";

interface Snapshot {
  patients: Patient[]; encounters: Encounter[]; beds: Bed[]; tasks: Task[]; approvals: Approval[]; agents: Agent[];
}

export interface Heal extends Snapshot {
  user: Me;
  /** The work type chosen at sign-in. It decides the workspace, the agent and what this person can sign. */
  role: string;
  switchWorkType: (role: string) => Promise<void>;
  signOut: () => Promise<void>;
  manifest: Manifest | null;
  persona: Persona;
  /** "error" only when the very first load failed. After that a failed refresh keeps the last good snapshot. */
  status: "loading" | "ready" | "error";
  error: string | null;
  /** When the snapshot on screen was last read from the server, or null if it never has been. */
  updatedAt: number | null;
  reload: () => Promise<void>;
  patient: (id: number | null | undefined) => Patient | undefined;
  encounterOf: (patientId: number) => Encounter | undefined;
  bed: (id: number | null | undefined) => Bed | undefined;
  pending: Approval[];
  view: string;
  param: string | null;
  go: (view: string, param?: string | number) => void;
  layout: Layout;
  setLayout: (change: Partial<Layout> | ((l: Layout) => Partial<Layout>)) => void;
  togglePanel: (p: PanelId) => void;
  /** Put a panel in a slot (null hides it), flip one side on or off, use a ready-made arrangement, start over. */
  movePanel: (p: PanelId, to: Slot | null) => void;
  flipSlot: (slot: Slot) => void;
  presetLayout: (id: string) => void;
  resetLayout: () => void;
  liaisonOpen: boolean;
  toggleLiaison: () => void;
  /** The name and character this person gave their agent, or the defaults. */
  agentLook: AgentLook;
}

export interface AgentLook { name: string; avatar: string; custom: boolean; defaultName: string }
const OLIVE: AgentLook = { name: "Olive", avatar: "sprout", custom: false, defaultName: "Olive" };

const Ctx = createContext<Heal | null>(null);

export function useHeal() {
  const v = useContext(Ctx);
  if (!v) throw new Error("useHeal outside HealProvider");
  return v;
}

function readHash(): [string, string | null] {
  const [v, p] = window.location.hash.replace(/^#\/?/, "").split("/");
  return [v || "home", p ?? null];
}

const EMPTY: Snapshot = { patients: [], encounters: [], beds: [], tasks: [], approvals: [], agents: [] };

export function HealProvider({ user, role, children }: { user: Me; role: string; children: React.ReactNode }) {
  const [snap, setSnap] = useState<Snapshot>(EMPTY);
  const [manifest, setManifest] = useState<Manifest | null>(null);
  const [status, setStatus] = useState<Heal["status"]>("loading");
  const [error, setError] = useState<string | null>(null);
  const [[view, param], setRoute] = useState<[string, string | null]>(["home", null]);
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const { layout, setLayout, apply, reset } = useLayout(user.username);
  const seq = useRef(0); // refreshes overlap, so only the newest answer may touch the snapshot
  const loaded = useRef(false);
  const menu = useRef<Manifest | null>(null);

  const reload = useCallback(async () => {
    const n = ++seq.current;
    try {
      const [patients, encounters, beds, tasks, approvals, agents] = await Promise.all([
        api<Patient[]>("/api/patients"), api<Encounter[]>("/api/encounters"), api<Bed[]>("/api/beds"),
        api<Task[]>("/api/tasks"), api<Approval[]>("/api/approvals?status="), api<Agent[]>("/api/agents"),
      ]);
      if (n !== seq.current) return; // an older refresh, overtaken by a newer one
      setSnap({ patients, encounters, beds, tasks, approvals, agents });
      loaded.current = true;
      setUpdatedAt(Date.now());
      setStatus("ready");
      setError(null);
    } catch (e) {
      if (n !== seq.current) return;
      setError((e as Error).message);
      // A snapshot already on screen stays there. Only a failed first load leaves nothing to show.
      if (!loaded.current) setStatus("error");
      return;
    }
    // The menu is fetched once when the work type is set. If that failed, try again with each refresh.
    if (!menu.current) {
      try {
        const m = await api<Manifest>(`/api/manifests/${role}`);
        if (n === seq.current) { menu.current = m; setManifest(m); }
      } catch { /* the next refresh tries again */ }
    }
  }, [role]);

  useEffect(() => {
    menu.current = null;
    setManifest(null);
    api<Manifest>(`/api/manifests/${role}`).then((m) => { menu.current = m; setManifest(m); })
      .catch((e) => { setError(e.message); if (!loaded.current) setStatus("error"); });
  }, [role]);

  useEffect(() => {
    reload();
    const t = setInterval(reload, 15000);
    return () => clearInterval(t);
  }, [reload]);

  useEffect(() => {
    const sync = () => setRoute(readHash());
    sync();
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, []);

  const go = useCallback((v: string, p?: string | number) => {
    const hash = v === "home" && p == null ? "" : `#${v}${p != null ? `/${p}` : ""}`;
    if (window.location.hash !== hash) {
      history.pushState(null, "", hash || window.location.pathname);
      setRoute([v, p != null ? String(p) : null]);
    }
    document.getElementById("main")?.scrollTo({ top: 0 });
  }, []);

  const value = useMemo<Heal>(() => {
    const byId = new Map(snap.patients.map((p) => [p.id, p]));
    const beds = new Map(snap.beds.map((b) => [b.id, b]));
    return {
      ...snap, user, role, manifest, status, error, updatedAt, reload,
      switchWorkType: async (r: string) => {
        // A failure used to be silent apart from an unhandled rejection: the button did nothing and the
        // person was left guessing which workspace they were in.
        try { await post("/api/auth/work-type", { work_type: r }); }
        catch (e) { toast("Could not switch workspace. You are still in this one.", "error", { detail: (e as Error).message }); return; }
        toast("Switching workspace…", "info", { icon: "swap_horiz" });
        setTimeout(() => window.location.replace("/"), 350);
      },
      signOut: async () => {
        try { await api("/api/auth/logout", { method: "POST" }); } catch {}
        try { localStorage.removeItem(TOKEN_KEY); localStorage.removeItem(VIEW_AS_KEY); sessionStorage.setItem("heal.bye", user.display_name); } catch {}
        window.location.replace("/login");
      },
      persona: {
        name: user.display_name, title: user.title || manifest?.display_name || ROLE_LABEL[role],
        initials: user.display_name.split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase(),
        icon: manifest?.manifest.icon ?? ROLE_ICON[role] ?? "person", blurb: manifest?.manifest.summary ?? "",
      },
      patient: (id) => (id == null ? undefined : byId.get(id)),
      encounterOf: (pid) => snap.encounters.find((e) => e.patient_id === pid),
      bed: (id) => (id == null ? undefined : beds.get(id)),
      pending: snap.approvals.filter((a) => a.status === "pending" && a.required_role === role),
      view, param, go, layout, setLayout,
      togglePanel: (p) => apply((l) => toggle(l, p)),
      movePanel: (p, to) => apply((l) => place(l, p, to)), flipSlot: (s) => apply((l) => toggleSlot(l, s)),
      presetLayout: (id) => apply((l) => withPreset(l, id)), resetLayout: reset,
      liaisonOpen: shown(layout, "liaison"), toggleLiaison: () => setLayout((l) => toggle(l, "liaison").next), // quiet: the button itself shows the state
      agentLook: OLIVE, // every agent is Olive, the Sprout mascot: no custom names or faces
    };
  }, [snap, user, role, manifest, status, error, updatedAt, reload, view, param, go, layout, setLayout, apply, reset]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
