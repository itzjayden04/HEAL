"use client";
// Top bar: search on the left, the status island in the middle, Liaison and the account menu on the right.
// The island replaces separate bells and counters: it shows the one thing that matters most right now,
// and opens into everything that needs you plus an at-a-glance row of rings.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { post } from "@/lib/api";
import { age, ago, clock } from "@/lib/format";
import { ROLE_LABEL } from "@/lib/roles";
import { useHeal } from "@/lib/store";
import { applyTheme, readTheme, type ThemePref } from "@/lib/theme";
import { useApi } from "@/lib/useApi";
import type { AuditEntry } from "@/lib/types";
import { Menu, MenuItem, MenuSection, Sheet, useClickAway } from "../overlay";
import { Avatar, Button, cx, ErrorNote, Field, Icon, inputCls, Kbd, Ring } from "../ui";
import { buildNotes, type Note } from "./notifications";

export function Logo({ compact = false }: { compact?: boolean }) {
  return (
    <span className="flex items-center gap-2">
      <span className="grid h-7 w-7 place-items-center rounded-[8px] text-white" style={{ background: "linear-gradient(150deg, var(--c-mint), var(--c-primary) 55%, var(--c-blue))" }}>
        <Icon name="ecg_heart" size={17} fill />
      </span>
      {!compact && <span className="hidden text-[17px] font-bold tracking-[-0.03em] sm:inline">HEAL</span>}
    </span>
  );
}

// ---------------------------------------------------------------- search
function PatientSearch() {
  const { patients, go, encounterOf, bed } = useHeal();
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const close = useCallback(() => setOpen(false), []);
  const ref = useClickAway(close, open);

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
    <div ref={ref} className="relative hidden w-full max-w-[300px] md:block">
      <label className="flex h-9 items-center gap-2 rounded-[10px] bg-well px-2.5 text-muted transition-shadow focus-within:ring-2 focus-within:ring-primary/25">
        <Icon name="search" size={18} />
        <input ref={input} value={q} onChange={(e) => { setQ(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && results[0]) { go("patient", results[0].id); setOpen(false); setQ(""); }
            if (e.key === "Escape") { setOpen(false); input.current?.blur(); }
          }}
          placeholder="Search" className="min-w-0 flex-1 bg-transparent text-body text-ink outline-none placeholder:text-faint" />
        <Kbd>⌘K</Kbd>
      </label>
      {open && q && (
        <div className="material-thick absolute inset-x-0 top-11 z-50 overflow-hidden rounded-2xl p-1.5 shadow-float animate-island">
          {results.length === 0 && <p className="px-3 py-3 text-muted">No patient matches “{q}”.</p>}
          {results.map((p) => {
            const e = encounterOf(p.id);
            return (
              <button key={p.id} onClick={() => { go("patient", p.id); setOpen(false); setQ(""); }} className="flex w-full items-center gap-3 rounded-[10px] px-2.5 py-2 text-left hover:bg-ink/[0.06]">
                <Avatar name={p.full_name} size={30} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{p.full_name} <span className="font-normal text-muted">{age(p.date_of_birth)}{p.sex}</span></span>
                  <span className="block truncate text-[12px] text-muted">{p.mrn}{e ? ` · ${bed(e.bed_id)?.label ?? e.department.toUpperCase()}` : " · not in hospital"}</span>
                </span>
                <Icon name="chevron_right" size={18} className="text-faint" />
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- status island
const SEEN_KEY = "heal.notes.seen";

function useGlance() {
  const h = useHeal();
  return useMemo(() => {
    const beds = h.beds.filter((b) => b.ward !== "ED Cubicles");
    const free = beds.filter((b) => b.status === "free").length;
    const ed = h.encounters.filter((e) => e.department === "ed");
    const triaged = ed.filter((e) => e.triage_level).length;
    const mine = h.approvals.filter((a) => a.required_role === h.role);
    const decided = mine.filter((a) => a.status !== "pending").length;
    const myTasks = h.tasks.filter((t) => t.assigned_role === h.role);
    const done = myTasks.filter((t) => t.status === "done").length;
    return [
      { key: "sign", label: "Signed", value: mine.length ? decided / mine.length : 1, text: `${h.pending.length} left`, color: "var(--c-orange)", icon: "front_hand" },
      { key: "triage", label: "Triaged", value: ed.length ? triaged / ed.length : 1, text: `${ed.length - triaged} waiting`, color: "var(--c-red)", icon: "monitor_heart" },
      { key: "beds", label: "Beds free", value: beds.length ? free / beds.length : 0, text: `${free} of ${beds.length}`, color: "var(--c-green)", icon: "bed" },
      { key: "tasks", label: "My tasks", value: myTasks.length ? done / myTasks.length : 1, text: `${myTasks.length - done} open`, color: "var(--c-blue)", icon: "checklist" },
    ];
  }, [h]);
}

function Island() {
  const h = useHeal();
  const { data: audit } = useApi<AuditEntry[]>(`/api/audit?limit=40&t=${h.approvals.length}-${h.tasks.length}`);
  const [open, setOpen] = useState(false);
  const [seen, setSeen] = useState(0);
  const [tick, setTick] = useState(0);
  const [now, setNow] = useState<string>("");
  const close = useCallback(() => setOpen(false), []);
  const ref = useClickAway(close, open);
  const glance = useGlance();
  useEffect(() => { try { setSeen(Number(localStorage.getItem(SEEN_KEY) ?? 0)); } catch {} }, []);
  useEffect(() => {
    const t = () => setNow(clock(new Date().toISOString()));
    t();
    const i = setInterval(() => { setTick((x) => x + 1); t(); }, 4000);
    return () => clearInterval(i);
  }, []);

  const notes = buildNotes(h, audit ?? []);
  const critical = notes.filter((n) => n.kind === "critical");
  const mine = notes.filter((n) => n.kind === "approval");
  const unread = notes.filter((n) => +new Date(n.ts) > seen).length;

  // What the collapsed island says, most important first. Several live items take turns.
  const live: { icon: string; text: string; tone: string; pulse?: boolean }[] = [];
  if (critical.length) live.push({ icon: "gpp_bad", text: critical.length === 1 ? critical[0].title : `${critical.length} safety blocks`, tone: "var(--c-red)", pulse: true });
  if (h.pending.length) live.push({ icon: "front_hand", text: `${h.pending.length} waiting for your sign-off`, tone: "var(--c-orange)" });
  const openTasks = h.tasks.filter((t) => t.assigned_role === h.role && t.status === "pending").length;
  if (openTasks) live.push({ icon: "checklist", text: `${openTasks} task${openTasks > 1 ? "s" : ""} for you`, tone: "var(--c-blue)" });
  const item = live.length ? live[tick % live.length] : { icon: "check_circle", text: "All clear", tone: "var(--c-green)" };

  function markRead() {
    const t = Date.now();
    setSeen(t);
    try { localStorage.setItem(SEEN_KEY, String(t)); } catch {}
  }
  const openNote = (n: Note) => {
    setOpen(false);
    if (n.approvalId) h.go("approvals", n.approvalId);
    else if (n.patientId) h.go("patient", n.patientId);
    else h.go("notifications");
  };

  return (
    <div ref={ref} className="relative flex justify-center">
      <button onClick={() => { setOpen(!open); if (!open) markRead(); }} aria-expanded={open} aria-label="Status: open what needs you"
        className="press flex h-9 max-w-[min(420px,64vw)] items-center gap-2.5 rounded-full bg-island py-1 pr-1.5 pl-3 text-white shadow-[0_6px_20px_-6px_rgb(0_0_0/0.5)] transition-all duration-500 dark:ring-1 dark:ring-white/15">
        <span key={item.text} className="flex min-w-0 items-center gap-2 animate-rise">
          <span className={cx("grid h-5 w-5 shrink-0 place-items-center rounded-full", item.pulse && "animate-pulse-ring")} style={{ color: item.tone }}>
            <Icon name={item.icon} size={17} fill />
          </span>
          <span className="truncate text-[12.5px] font-semibold">{item.text}</span>
        </span>
        <span className="ml-1 flex shrink-0 items-center gap-1.5">
          {live.length > 1 && <span className="flex gap-0.5">{live.map((l, i) => <span key={i} className={cx("h-1 w-1 rounded-full", i === tick % live.length ? "bg-white" : "bg-white/30")} />)}</span>}
          <span className="hidden text-[12px] font-medium text-white/60 tnum sm:inline">{now}</span>
          <span className="grid h-7 min-w-7 place-items-center rounded-full bg-white/12 px-1.5 text-[11px] font-bold tnum">{unread || <Icon name="expand_more" size={16} />}</span>
        </span>
      </button>

      {open && (
        <div className="fixed inset-x-3 top-14 z-50 mx-auto max-w-[440px] overflow-hidden rounded-[26px] bg-island text-white dark:ring-1 dark:ring-white/15 sm:absolute sm:inset-x-auto sm:top-11 sm:w-[440px] shadow-[0_30px_80px_-20px_rgb(0_0_0/0.6)] animate-island">
          <div className="grid grid-cols-4 gap-2 px-4 pt-4 pb-3">
            {glance.map((g) => (
              <div key={g.key} className="flex flex-col items-center gap-1.5 text-center">
                <Ring value={g.value} color={g.color} size={54} stroke={5} icon={g.icon} />
                <span className="text-[11px] font-semibold leading-tight">{g.label}<span className="block font-normal text-white/55 tnum">{g.text}</span></span>
              </div>
            ))}
          </div>
          <div className="max-h-[50dvh] overflow-y-auto border-t border-white/10 px-2 py-2 scrollbar-thin">
            {[...critical, ...mine].length === 0 && notes.length === 0 && <p className="px-3 py-6 text-center text-white/60">Nothing needs you right now.</p>}
            {[["Needs you", [...critical, ...mine]], ["Recent", notes.filter((n) => n.kind === "update").slice(0, 5)]].map(([title, list]) =>
              (list as Note[]).length > 0 && (
                <div key={title as string} className="pb-1">
                  <p className="px-3 pt-2 pb-1 text-[11px] font-semibold uppercase tracking-[0.06em] text-white/45">{title as string}</p>
                  {(list as Note[]).slice(0, 6).map((n) => (
                    <button key={n.id} onClick={() => openNote(n)} className="flex w-full items-center gap-3 rounded-2xl px-3 py-2 text-left hover:bg-white/8">
                      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full"
                        style={{ background: n.kind === "critical" ? "var(--c-red)" : n.kind === "approval" ? "var(--c-orange)" : "rgb(255 255 255 / 0.12)" }}>
                        <Icon name={n.icon} size={17} fill />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13px] font-semibold">{n.title}</span>
                        <span className="block truncate text-[12px] text-white/60">{n.body}</span>
                      </span>
                      <span className="shrink-0 text-[11px] text-white/40 tnum">{ago(n.ts).replace(" ago", "")}</span>
                    </button>
                  ))}
                </div>
              ))}
          </div>
          <div className="grid grid-cols-2 gap-2 border-t border-white/10 p-3">
            <button onClick={() => { setOpen(false); h.go("approvals"); }} className="press h-10 rounded-full bg-white/12 text-[13px] font-semibold hover:bg-white/18">Approvals</button>
            <button onClick={() => { setOpen(false); h.go("notifications"); }} className="press h-10 rounded-full bg-white text-[13px] font-semibold text-black hover:bg-white/90">All notifications</button>
          </div>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- account menu
function AccountMenu() {
  const h = useHeal();
  const [theme, setTheme] = useState<ThemePref>("system");
  const [pw, setPw] = useState(false);
  const isAdmin = h.user.role === "admin";
  useEffect(() => setTheme(readTheme()), []);
  useEffect(() => {
    if (theme !== "system") return;
    const m = window.matchMedia("(prefers-color-scheme: dark)");
    const f = () => applyTheme("system");
    m.addEventListener("change", f);
    return () => m.removeEventListener("change", f);
  }, [theme]);
  const pick = (t: ThemePref) => { setTheme(t); applyTheme(t); };

  return (
    <>
      <Menu label="Account" width={300} trigger={(open) => (
        <span className={cx("flex items-center gap-2.5 rounded-full py-1 pr-2 pl-1 transition-colors hover:bg-well", open && "bg-well")}>
          <Avatar name={h.persona.name} size={30} />
          <span className="hidden max-w-[160px] text-left leading-tight xl:block">
            <span className="block truncate text-[12.5px] font-semibold">{h.persona.name}</span>
            <span className="block truncate text-[11px] text-muted">{h.manifest?.display_name ?? ROLE_LABEL[h.role]}</span>
          </span>
          <Icon name="expand_more" size={16} className="hidden text-faint xl:block" />
        </span>
      )}>
        <div className="flex items-center gap-3 px-2.5 pt-2 pb-3">
          <Avatar name={h.persona.name} size={42} />
          <div className="min-w-0">
            <p className="truncate text-title font-semibold">{h.user.display_name}</p>
            <p className="truncate text-[12px] text-muted">@{h.user.username} · {h.persona.title}</p>
          </div>
        </div>
        <MenuSection title="Appearance">
          <div className="mx-1.5 mb-1 grid grid-cols-3 gap-1 rounded-[11px] bg-well p-1">
            {([["light", "light_mode", "Light"], ["dark", "dark_mode", "Dark"], ["system", "contrast", "Auto"]] as const).map(([k, icon, label]) => (
              <button key={k} onClick={() => pick(k)} className={cx("press flex h-12 flex-col items-center justify-center gap-0.5 rounded-[8px] text-[11px] font-semibold",
                theme === k ? "bg-seg text-ink shadow-[0_1px_3px_rgb(0_0_0/0.12)]" : "text-muted hover:text-ink")}>
                <Icon name={icon} size={18} fill={theme === k} />{label}
              </button>
            ))}
          </div>
        </MenuSection>
        {h.user.work_types.length > 1 && (
          <MenuSection title="Work type">
            <div className="max-h-64 overflow-y-auto scrollbar-thin">
              {h.user.work_types.map((w) => (
                <MenuItem key={w.role} icon={w.icon} label={w.display_name} checked={h.role === w.role}
                  onClick={() => { if (w.role !== h.role) h.switchWorkType(w.role); }} />
              ))}
            </div>
          </MenuSection>
        )}
        <MenuSection>
          {isAdmin && <MenuItem icon="manage_accounts" label="Staff accounts" onClick={() => h.go("staff")} />}
          <MenuItem icon="key" label="Change password" onClick={() => setPw(true)} />
          <MenuItem icon="logout" label="Sign out" destructive onClick={h.signOut} />
        </MenuSection>
      </Menu>
      <PasswordSheet open={pw} onClose={() => setPw(false)} />
    </>
  );
}

function PasswordSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true); setErr(null);
    try { await post("/api/auth/password", { current, new: next }); setDone(true); setCurrent(""); setNext(""); }
    catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }
  return (
    <Sheet open={open} onClose={() => { setDone(false); onClose(); }} title="Change password" subtitle="At least 6 characters." width={420}>
      <div className="space-y-4 rounded-card bg-surface p-4 shadow-card">
        <Field label="Current password"><input type="password" value={current} onChange={(e) => setCurrent(e.target.value)} className={inputCls} autoComplete="current-password" /></Field>
        <Field label="New password"><input type="password" value={next} onChange={(e) => setNext(e.target.value)} className={inputCls} autoComplete="new-password" /></Field>
        {err && <ErrorNote error={err} />}
        {done && <p className="flex items-center gap-1.5 text-ok"><Icon name="check_circle" size={17} fill /> Password changed.</p>}
        <Button variant="primary" className="w-full" disabled={busy || !current || next.length < 6} onClick={save}>{busy ? "Saving…" : "Save password"}</Button>
      </div>
    </Sheet>
  );
}

// ---------------------------------------------------------------- layout controls (VS Code style)
function LayoutControls() {
  const { layout, setLayout, resetLayout, liaisonOpen, toggleLiaison } = useHeal();
  const mod = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl+";
  const btn = (active: boolean) => cx("press grid h-8 w-8 place-items-center rounded-lg transition-colors",
    active ? "bg-primary/12 text-primary" : "text-muted hover:bg-well hover:text-ink");
  const navIcon = layout.navSide === "left" ? "left_panel_open" : "right_panel_open";
  const liaisonIcon = layout.liaisonDock === "bottom" ? "bottom_panel_open" : layout.liaisonDock === "left" ? "left_panel_open" : "right_panel_open";
  return (
    <div className="hidden items-center gap-0.5 rounded-xl bg-well/70 p-0.5 md:flex">
      <button aria-label="Show or hide navigation" title={`Navigation (${mod}B)`} onClick={() => setLayout({ nav: !layout.nav })} className={btn(layout.nav)}>
        <Icon name={navIcon} size={18} fill={layout.nav} />
      </button>
      <button aria-label="Show or hide the bottom panel" title={`Panel (${mod}J)`} onClick={() => setLayout({ panel: !layout.panel })} className={btn(layout.panel)}>
        <Icon name="bottom_panel_open" size={18} fill={layout.panel} />
      </button>
      <button aria-label="Show or hide Liaison" title={`Liaison (${mod}${mod === "⌘" ? "⌥" : "Alt+"}B)`} onClick={toggleLiaison} className={cx(btn(liaisonOpen), "hidden lg:grid")}>
        <Icon name={liaisonIcon} size={18} fill={liaisonOpen} />
      </button>
      <Menu label="Customize layout" width={280} trigger={(open) => (
        <span className={btn(open)}><Icon name="dashboard_customize" size={18} /></span>
      )}>
        <MenuSection title="Navigation">
          <div className="mx-1.5 mb-1 grid grid-cols-2 gap-1 rounded-[11px] bg-well p-1">
            {(["left", "right"] as const).map((sd) => (
              <button key={sd} onClick={() => setLayout({ navSide: sd, nav: true })} className={cx("press flex h-10 items-center justify-center gap-1.5 rounded-[8px] text-[12px] font-semibold",
                layout.navSide === sd ? "bg-seg text-ink shadow-[0_1px_3px_rgb(0_0_0/0.12)]" : "text-muted hover:text-ink")}>
                <Icon name={sd === "left" ? "dock_to_right" : "dock_to_left"} size={17} />{sd === "left" ? "Left" : "Right"}
              </button>
            ))}
          </div>
        </MenuSection>
        <MenuSection title="Liaison">
          <div className="mx-1.5 mb-1 grid grid-cols-3 gap-1 rounded-[11px] bg-well p-1">
            {(["left", "bottom", "right"] as const).map((d) => (
              <button key={d} onClick={() => setLayout(d === "bottom" ? { liaisonDock: d, panel: true, panelTab: "liaison", liaison: true } : { liaisonDock: d, liaison: true, ...(layout.panelTab === "liaison" ? { panelTab: "jobs" } : {}) })}
                className={cx("press flex h-12 flex-col items-center justify-center gap-0.5 rounded-[8px] text-[11px] font-semibold",
                  layout.liaisonDock === d ? "bg-seg text-ink shadow-[0_1px_3px_rgb(0_0_0/0.12)]" : "text-muted hover:text-ink")}>
                <Icon name={d === "left" ? "left_panel_open" : d === "right" ? "right_panel_open" : "bottom_panel_open"} size={18} />
                {d[0].toUpperCase() + d.slice(1)}
              </button>
            ))}
          </div>
        </MenuSection>
        <MenuSection title="Show">
          <MenuItem icon="side_navigation" label="Navigation" detail={`${mod}B`} checked={layout.nav} onClick={() => setLayout({ nav: !layout.nav })} />
          <MenuItem icon="bottom_panel_open" label="Bottom panel" detail={`${mod}J`} checked={layout.panel} onClick={() => setLayout({ panel: !layout.panel })} />
          <MenuItem icon="hub" label="Liaison" checked={liaisonOpen} onClick={toggleLiaison} />
        </MenuSection>
        <MenuSection>
          <MenuItem icon="restart_alt" label="Reset layout" onClick={resetLayout} />
        </MenuSection>
      </Menu>
    </div>
  );
}

export function Header() {
  const { go } = useHeal();
  return (
    <header className="material relative z-40 grid h-14 shrink-0 grid-cols-[1fr_auto_1fr] items-center gap-3 border-b border-line/70 px-3 md:px-5">
      <div className="flex min-w-0 items-center gap-4">
        <button onClick={() => go("home")} aria-label="Home" className="press"><Logo /></button>
        <PatientSearch />
      </div>
      <Island />
      <div className="flex items-center justify-end gap-1.5">
        <LayoutControls />
        <AccountMenu />
      </div>
    </header>
  );
}
