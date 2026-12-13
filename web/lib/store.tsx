"use client";
// One shared snapshot of the hospital for every screen, refreshed after each action and every 15 seconds.
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { api, post, TOKEN_KEY, VIEW_AS_KEY } from "./api";
import { type Layout, type PanelId, place, shown, type Slot, toggle, useLayout } from "./layout";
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
  status: "loading" | "ready" | "error";
  error: string | null;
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
  resetLayout: () => void;
  /** Put a panel in a slot (null hides it). A taken slot swaps or hides its panel; never two in one slot. */
  movePanel: (p: PanelId, to: Slot | null) => void;
  togglePanel: (p: PanelId) => void;
  liaisonOpen: boolean;
  toggleLiaison: () => void;
  /** The name and character this person gave their agent, or the defaults. */
  agentLook: AgentLook;
  setAgentLook: (look: { agent_name: string | null; agent_avatar: string | null }) => Promise<void>;
}

export interface AgentLook { name: string; avatar: string; custom: boolean; defaultName: string }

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
  const { layout, setLayout, apply, reset: resetLayout } = useLayout(user.username);
  const [look, setLook] = useState({ agent_name: user.agent_name ?? null, agent_avatar: user.agent_avatar ?? null });
  const setAgentLook = useCallback(async (l: { agent_name: string | null; agent_avatar: string | null }) => {
    const saved = await api<typeof l>("/api/auth/me/agent", { method: "PUT", body: JSON.stringify(l) });
    setLook(saved);
    toast(saved.agent_name ? `Say hello to ${saved.agent_name}` : "Your agent is back to its default look", "ok", { icon: "waving_hand" });
  }, []);

  const reload = useCallback(async () => {
    try {
      const [patients, encounters, beds, tasks, approvals, agents] = await Promise.all([
        api<Patient[]>("/api/patients"), api<Encounter[]>("/api/encounters"), api<Bed[]>("/api/beds"),
        api<Task[]>("/api/tasks"), api<Approval[]>("/api/approvals?status="), api<Agent[]>("/api/agents"),
      ]);
      setSnap({ patients, encounters, beds, tasks, approvals, agents });
      setStatus("ready");
      setError(null);
    } catch (e) {
      setError((e as Error).message);
      setStatus("error");
    }
  }, []);

  useEffect(() => {
    setManifest(null);
    api<Manifest>(`/api/manifests/${role}`).then(setManifest).catch((e) => { setError(e.message); setStatus("error"); });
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
      ...snap, user, role, manifest, status, error, reload,
      switchWorkType: async (r: string) => {
        await post("/api/auth/work-type", { work_type: r });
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
      view, param, go, layout, setLayout, resetLayout,
      movePanel: (p, to) => apply((l) => place(l, p, to)),
      togglePanel: (p) => apply((l) => toggle(l, p)),
      liaisonOpen: shown(layout, "liaison"), toggleLiaison: () => setLayout((l) => toggle(l, "liaison").next), // quiet: the button itself shows the state
      agentLook: (() => {
        const def = manifest?.manifest.agents?.find((a) => a !== "liaison") ?? manifest?.manifest.agents?.[0];
        const defaultName = snap.agents.find((a) => a.name === def)?.display_name ?? "Your agent";
        return { name: look.agent_name || defaultName, avatar: look.agent_avatar || "sprout", custom: !!(look.agent_name || look.agent_avatar), defaultName };
      })(),
      setAgentLook,
    };
  }, [snap, user, role, manifest, status, error, reload, view, param, go, layout, setLayout, resetLayout, apply, look, setAgentLook]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
