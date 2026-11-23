"use client";
// One shared snapshot of the hospital for every screen, refreshed after each action and every 15 seconds.
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { api, TOKEN_KEY, VIEW_AS_KEY } from "./api";
import { persona, ROLE_LABEL, type Persona } from "./roles";
import type { Agent, Approval, Bed, Encounter, Manifest, Patient, StaffUser, Task } from "./types";

export const ROLE_KEY = VIEW_AS_KEY;

interface Snapshot {
  patients: Patient[]; encounters: Encounter[]; beds: Bed[]; tasks: Task[]; approvals: Approval[]; agents: Agent[];
}

export interface Heal extends Snapshot {
  user: StaffUser;
  /** The workspace being shown. Staff always see their own; administrators can view any. */
  role: string;
  viewAs: (role: string | null) => void;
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
  liaisonOpen: boolean;
  setLiaisonOpen: (open: boolean) => void;
}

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

export function HealProvider({ user, role, onViewAs, children }: {
  user: StaffUser; role: string; onViewAs: (role: string | null) => void; children: React.ReactNode;
}) {
  const [snap, setSnap] = useState<Snapshot>(EMPTY);
  const [manifest, setManifest] = useState<Manifest | null>(null);
  const [status, setStatus] = useState<Heal["status"]>("loading");
  const [error, setError] = useState<string | null>(null);
  const [[view, param], setRoute] = useState<[string, string | null]>(["home", null]);
  const [liaisonOpen, setLiaisonOpenState] = useState(false);
  useEffect(() => {
    let saved: string | null = null;
    try { saved = localStorage.getItem("heal.liaison"); } catch {}
    setLiaisonOpenState(saved ? saved === "1" : window.innerWidth >= 1600);
  }, []);
  const setLiaisonOpen = useCallback((open: boolean) => {
    setLiaisonOpenState(open);
    try { localStorage.setItem("heal.liaison", open ? "1" : "0"); } catch {}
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
      ...snap, user, role, manifest, status, error, reload, viewAs: onViewAs,
      signOut: async () => {
        try { await api("/api/auth/logout", { method: "POST" }); } catch {}
        try { localStorage.removeItem(TOKEN_KEY); localStorage.removeItem(VIEW_AS_KEY); } catch {}
        window.location.replace("/login");
      },
      persona: { ...persona(role), name: user.display_name, title: user.title || ROLE_LABEL[user.role] || user.role },
      patient: (id) => (id == null ? undefined : byId.get(id)),
      encounterOf: (pid) => snap.encounters.find((e) => e.patient_id === pid),
      bed: (id) => (id == null ? undefined : beds.get(id)),
      pending: snap.approvals.filter((a) => a.status === "pending" && a.required_role === role),
      view, param, go, liaisonOpen, setLiaisonOpen,
    };
  }, [snap, user, role, onViewAs, manifest, status, error, reload, view, param, go, liaisonOpen, setLiaisonOpen]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
