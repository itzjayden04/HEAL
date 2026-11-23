"use client";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { age, ago } from "@/lib/format";
import { ROLE_KEY, useHeal } from "@/lib/store";
import { useApi } from "@/lib/useApi";
import type { AuditEntry } from "@/lib/types";
import { Avatar, cx, Icon, Kbd } from "../ui";
import { buildNotes } from "./notifications";

export function Logo({ compact = false }: { compact?: boolean }) {
  return (
    <span className="flex items-center gap-2">
      <span className="grid h-7 w-7 place-items-center rounded-lg bg-primary text-white">
        <Icon name="ecg_heart" size={17} />
      </span>
      {!compact && <span className="text-[16px] font-bold tracking-[-0.03em]">HEAL</span>}
    </span>
  );
}

function useClickAway(onAway: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const h = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) onAway(); };
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, [onAway]);
  return ref;
}

function PatientSearch() {
  const { patients, go, encounterOf, bed } = useHeal();
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const ref = useClickAway(() => setOpen(false));

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); input.current?.focus(); setOpen(true); }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, []);

  const results = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!s) return [];
    return patients.filter((p) => {
      const b = bed(encounterOf(p.id)?.bed_id);
      return p.full_name.toLowerCase().includes(s) || p.mrn.toLowerCase().includes(s) || b?.label.toLowerCase().includes(s);
    }).slice(0, 6);
  }, [q, patients, bed, encounterOf]);

  return (
    <div ref={ref} className="relative hidden w-full max-w-sm md:block">
      <label className="flex h-8 items-center gap-2 rounded-lg bg-well px-2.5 text-muted transition-colors focus-within:bg-surface focus-within:ring-1 focus-within:ring-line-strong">
        <Icon name="search" size={17} />
        <input
          ref={input}
          value={q}
          onChange={(e) => { setQ(e.target.value); setOpen(true); }}
          onFocus={() => setOpen(true)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && results[0]) { go("patient", results[0].id); setOpen(false); setQ(""); }
            if (e.key === "Escape") { setOpen(false); input.current?.blur(); }
          }}
          placeholder="Search patients, MRN or bed"
          className="min-w-0 flex-1 bg-transparent text-body text-ink outline-none placeholder:text-faint"
        />
        <Kbd>⌘K</Kbd>
      </label>
      {open && q && (
        <div className="absolute inset-x-0 top-10 z-40 overflow-hidden rounded-xl border border-line bg-surface p-1 shadow-float">
          {results.length === 0 && <p className="px-3 py-3 text-muted">No patient matches “{q}”.</p>}
          {results.map((p) => {
            const e = encounterOf(p.id);
            return (
              <button key={p.id} onClick={() => { go("patient", p.id); setOpen(false); setQ(""); }} className="flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left hover:bg-canvas">
                <Avatar name={p.full_name} size={28} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{p.full_name} <span className="font-normal text-muted">{age(p.date_of_birth)}{p.sex}</span></span>
                  <span className="block truncate text-[12px] text-muted">{p.mrn}{e ? ` · ${bed(e.bed_id)?.label ?? e.department.toUpperCase()}` : " · not in hospital"}</span>
                </span>
                <Icon name="arrow_forward" size={16} className="text-faint" />
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

const SEEN_KEY = "heal.notes.seen";

function Notifications() {
  const h = useHeal();
  const { data: audit } = useApi<AuditEntry[]>(`/api/audit?limit=40&t=${h.approvals.length}`);
  const [open, setOpen] = useState(false);
  const [seen, setSeen] = useState(0);
  const ref = useClickAway(() => setOpen(false));
  useEffect(() => { try { setSeen(Number(localStorage.getItem(SEEN_KEY) ?? 0)); } catch {} }, []);
  const notes = buildNotes(h, audit ?? []);
  const unread = notes.filter((n) => +new Date(n.ts) > seen).length;

  function markRead() {
    const now = Date.now();
    setSeen(now);
    try { localStorage.setItem(SEEN_KEY, String(now)); } catch {}
  }

  return (
    <div ref={ref} className="relative">
      <button aria-label="Notifications" onClick={() => setOpen(!open)} className={cx("relative grid h-8 w-8 place-items-center rounded-lg text-muted hover:bg-well hover:text-ink", open && "bg-well text-ink")}>
        <Icon name="notifications" size={20} />
        {unread > 0 && <span className="absolute top-1 right-1 grid h-3.5 min-w-3.5 place-items-center rounded-full bg-critical px-0.5 text-[9px] font-bold text-white tnum">{unread}</span>}
      </button>
      {open && (
        <div className="absolute right-0 top-10 z-40 w-[380px] max-w-[calc(100vw-2rem)] overflow-hidden rounded-xl border border-line bg-surface shadow-float animate-rise">
          <div className="flex items-center justify-between border-b border-line px-4 py-3">
            <h3 className="text-title font-semibold">Notifications</h3>
            <button onClick={markRead} className="text-[12px] font-medium text-primary hover:underline">Mark all read</button>
          </div>
          <ul className="max-h-[420px] divide-y divide-line overflow-y-auto scrollbar-thin">
            {notes.length === 0 && <li className="px-4 py-8 text-center text-muted">You’re all caught up.</li>}
            {notes.slice(0, 7).map((n) => (
              <li key={n.id}>
                <button
                  onClick={() => { setOpen(false); n.approvalId ? h.go("approvals", n.approvalId) : n.patientId ? h.go("patient", n.patientId) : h.go("notifications"); }}
                  className="flex w-full gap-3 px-4 py-3 text-left hover:bg-canvas"
                >
                  <span className={cx("grid h-7 w-7 shrink-0 place-items-center rounded-full",
                    n.kind === "critical" ? "bg-critical-bg text-critical" : n.kind === "approval" ? "bg-t2-bg text-t2" : "bg-well text-muted")}>
                    <Icon name={n.icon} size={16} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-start justify-between gap-2">
                      <span className={cx("font-medium", n.kind === "critical" && "text-critical")}>{n.title}</span>
                      {+new Date(n.ts) > seen && <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-primary" />}
                    </span>
                    <span className="line-clamp-2 text-[12px] text-muted">{n.body}</span>
                    <span className="text-[11px] text-faint tnum">{ago(n.ts)}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <button onClick={() => { setOpen(false); h.go("notifications"); }} className="flex w-full items-center justify-center gap-1 border-t border-line py-2.5 text-[12px] font-medium text-muted hover:bg-canvas hover:text-ink">
            View all notifications <Icon name="arrow_forward" size={14} />
          </button>
        </div>
      )}
    </div>
  );
}

export function Header() {
  const router = useRouter();
  const { manifest, persona, pending, go, liaisonOpen, setLiaisonOpen } = useHeal();
  return (
    <header className="flex h-14 shrink-0 items-center gap-4 border-b border-line bg-surface/90 px-4 backdrop-blur md:px-5">
      <button onClick={() => go("home")} aria-label="Home"><Logo /></button>
      <div className="mx-2 hidden h-5 w-px bg-line md:block" />
      <PatientSearch />

      <div className="ml-auto flex items-center gap-1.5">
        {pending.length > 0 && (
          <button onClick={() => go("approvals")} className="mr-1 hidden h-8 items-center gap-1.5 rounded-full border border-t2-line bg-t2-bg px-3 text-[12px] font-semibold text-t2 sm:flex">
            <Icon name="front_hand" size={15} /> {pending.length} to approve
          </button>
        )}
        <Notifications />
        <button
          aria-label="Toggle Liaison"
          onClick={() => setLiaisonOpen(!liaisonOpen)}
          className={cx("hidden h-8 items-center gap-1.5 rounded-lg px-2.5 text-[12px] font-medium lg:flex", liaisonOpen ? "bg-primary-soft text-primary" : "text-muted hover:bg-well hover:text-ink")}
        >
          <Icon name="hub" size={18} /> Liaison
        </button>
        <div className="mx-1.5 h-5 w-px bg-line" />
        <button
          onClick={() => { try { localStorage.removeItem(ROLE_KEY); } catch {} router.push("/login"); }}
          title="Switch role"
          className="flex items-center gap-2.5 rounded-lg py-1 pr-1.5 pl-1 hover:bg-well"
        >
          <Avatar name={persona.name} size={30} />
          <span className="hidden text-left leading-tight sm:block">
            <span className="block text-[12.5px] font-semibold">{persona.name}</span>
            <span className="block text-[11px] text-muted">{manifest?.display_name ?? "…"} · {persona.title}</span>
          </span>
          <Icon name="unfold_more" size={16} className="text-faint" />
        </button>
      </div>
    </header>
  );
}
