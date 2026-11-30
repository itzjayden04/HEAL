"use client";
// Top bar: search on the left, the status island in the middle, Liaison and the account menu on the right.
// The island replaces separate bells and counters: it shows the one thing that matters most right now,
// and opens into everything that needs you plus an at-a-glance row of rings.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { patch } from "@/lib/api";
import { age, ago, clock, duration, minutesSince } from "@/lib/format";
import { PANEL, type PanelId, type Slot, slotOf } from "@/lib/layout";
import { useShift } from "@/lib/shift";
import { ROLE_LABEL } from "@/lib/roles";
import { useHeal } from "@/lib/store";
import { applyTheme, readTheme, type ThemePref } from "@/lib/theme";
import { toast } from "@/lib/toast";
import { useApi } from "@/lib/useApi";
import type { AuditEntry, StaffStats } from "@/lib/types";
import { Menu, MenuItem, MenuSection, Sheet, useClickAway } from "../overlay";
import { Avatar, cx, Icon, Kbd, Ring } from "../ui";
import { focusFor, type Live } from "./focus";
import { openHelp } from "./Help";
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

// ---------------------------------------------------------------- dynamic island
// Tracks live progress for the role you signed in as (see focus.ts): the job you have started, the shift at a
// glance as rings, and what needs you. Collapsed, it takes turns showing the most important live items.
const SEEN_KEY = "heal.notes.seen";

function Island() {
  const h = useHeal();
  const isAdmin = h.role === "admin";
  const { data: audit } = useApi<AuditEntry[]>(`/api/activity?limit=40&t=${h.approvals.length}-${h.tasks.length}`);
  const [open, setOpen] = useState(false);
  const [seen, setSeen] = useState(0);
  const [tick, setTick] = useState(0);
  const [now, setNow] = useState<string>("");
  const [busy, setBusy] = useState<number | null>(null);
  const { data: staff } = useApi<StaffStats>(isAdmin ? `/api/staff/stats?t=${Math.floor(tick / 8)}` : null);
  const close = useCallback(() => setOpen(false), []);
  const ref = useClickAway(close, open);
  const shift = useShift(h.user.username, h.role, h.manifest?.manifest.group);
  useEffect(() => { try { setSeen(Number(localStorage.getItem(SEEN_KEY) ?? 0)); } catch {} }, []);
  useEffect(() => {
    const t = () => setNow(clock(new Date().toISOString()));
    t();
    const i = setInterval(() => { setTick((x) => x + 1); t(); }, 4000);
    return () => clearInterval(i);
  }, []);

  const focus = focusFor(h, { progress: shift.progress, done: shift.done.filter((i) => i < shift.items.length).length, total: shift.items.length }, staff);
  const notes = buildNotes(h, audit ?? []);
  // Safety blocks go to the people who can act on them: the doctor who would sign, pharmacy and the administrator.
  const critical = notes.filter((n) => n.kind === "critical" && (["pharmacist", "admin"].includes(h.role)
    || h.approvals.find((a) => a.id === n.approvalId)?.required_role === h.role));
  const mine = notes.filter((n) => n.kind === "approval");
  const unread = notes.filter((n) => +new Date(n.ts) > seen).length;
  const live = critical.length && !focus.live.some((l) => l.pulse)
    ? [{ icon: "gpp_bad", text: critical[0].title, tone: "var(--c-red)", pulse: true, go: "notifications" } as Live, ...focus.live] : focus.live;
  const item: Live = live.length ? live[tick % live.length] : { icon: "check_circle", text: "All clear", tone: "var(--c-green)" };
  const lead = focus.now[0];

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
  const goto = (v?: string, p?: string | number) => { if (!v) return; setOpen(false); h.go(v, p); };
  async function finish(id: number) {
    setBusy(id);
    try { await patch(`/api/tasks/${id}`, { status: "done", changed_by: h.persona.name, role: h.role }); await h.reload(); }
    catch {} finally { setBusy(null); }
  }

  return (
    <div ref={ref} className="relative flex justify-center">
      <button onClick={() => { setOpen(!open); if (!open) markRead(); }} aria-expanded={open} aria-label="Status: open what needs you"
        className="fx-soft flex h-9 max-w-[min(440px,64vw)] items-center gap-2.5 rounded-full bg-island py-1 pr-1.5 pl-3 text-white shadow-[0_6px_20px_-6px_rgb(0_0_0/0.5)] transition-all duration-500 dark:ring-1 dark:ring-white/15">
        <span key={item.text} className="flex min-w-0 items-center gap-2 animate-rise">
          <span className={cx("grid h-5 w-5 shrink-0 place-items-center rounded-full", item.pulse && "animate-pulse-ring")} style={{ color: item.tone }}>
            <Icon name={item.icon} size={17} fill />
          </span>
          <span className="truncate text-[12.5px] font-semibold">{item.text}</span>
        </span>
        <span className="ml-1 flex shrink-0 items-center gap-1.5">
          {live.length > 1 && <span className="flex gap-0.5">{live.map((l, i) => <span key={i} className={cx("h-1 w-1 rounded-full", i === tick % live.length ? "bg-white" : "bg-white/30")} />)}</span>}
          <span className="hidden text-[12px] font-medium text-white/60 tnum sm:inline">{now}</span>
          {lead ? <Ring value={shift.progress} color="var(--c-green)" size={26} stroke={3} icon="play_arrow" />
            : <span className="grid h-7 min-w-7 place-items-center rounded-full bg-white/12 px-1.5 text-[11px] font-bold tnum">{unread || <Icon name="expand_more" size={16} />}</span>}
        </span>
      </button>

      {open && (
        <div className="fixed inset-x-3 top-14 z-50 mx-auto max-w-[460px] overflow-hidden rounded-[26px] bg-island text-white dark:ring-1 dark:ring-white/15 sm:absolute sm:inset-x-auto sm:top-11 sm:w-[460px] shadow-[0_30px_80px_-20px_rgb(0_0_0/0.6)] animate-island">
          <div className="flex items-center justify-between px-5 pt-4">
            <p className="flex items-center gap-1 text-[11px] font-semibold uppercase tracking-[0.06em] text-white/50">{focus.title} · {h.manifest?.display_name}</p>
            <span className="text-[12px] text-white/50 tnum">{now}</span>
          </div>
          {focus.now.length > 0 && (
            <div className="mx-3 mt-3 space-y-1.5">
              {focus.now.slice(0, 3).map((n) => (
                <div key={n.task.id} className="flex items-center gap-3 rounded-2xl bg-white/8 px-3 py-2.5">
                  <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-sys-green/20 text-sys-green"><Icon name="play_arrow" size={18} fill /></span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-semibold">{n.task.title}</span>
                    <span className="block truncate text-[12px] text-white/60">In progress {duration(minutesSince(n.since))}{n.patient ? ` · ${n.patient}` : ""}</span>
                  </span>
                  <button disabled={busy === n.task.id} onClick={() => finish(n.task.id)} className="fx-primary h-8 rounded-full bg-white px-3 text-[12px] font-semibold text-black disabled:opacity-50">Done</button>
                </div>
              ))}
            </div>
          )}
          <div className="grid grid-cols-4 gap-2 px-4 pt-4 pb-3">
            {focus.gauges.map((g) => (
              <button key={g.key} onClick={() => goto(g.go)} className="flex flex-col items-center gap-1.5 rounded-2xl py-1 text-center hover:bg-white/6">
                <Ring value={g.value} color={g.color} size={54} stroke={5} icon={g.icon} />
                <span className="text-[11px] font-semibold leading-tight">{g.label}<span className="block font-normal text-white/55 tnum">{g.text}</span></span>
              </button>
            ))}
          </div>
          <div className="max-h-[42dvh] overflow-y-auto border-t border-white/10 px-2 py-2 scrollbar-thin">
            {live.length > 0 && (
              <div className="pb-1">
                <p className="px-3 pt-2 pb-1 text-[11px] font-semibold uppercase tracking-[0.06em] text-white/45">Live</p>
                {live.slice(0, 5).map((l, i) => (
                  <button key={i} onClick={() => goto(l.go, l.param)} className="flex w-full items-center gap-3 rounded-2xl px-3 py-2 text-left hover:bg-white/8">
                    <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-white/10" style={{ color: l.tone }}><Icon name={l.icon} size={17} fill /></span>
                    <span className="min-w-0 flex-1 truncate text-[13px] font-semibold">{l.text}</span>
                    <Icon name="chevron_right" size={16} className="text-white/30" />
                  </button>
                ))}
              </div>
            )}
            {[["Needs you", [...critical, ...mine]], ["Recent", notes.filter((n) => n.kind === "update").slice(0, 4)]].map(([title, list]) =>
              (list as Note[]).length > 0 && (
                <div key={title as string} className="pb-1">
                  <p className="px-3 pt-2 pb-1 text-[11px] font-semibold uppercase tracking-[0.06em] text-white/45">{title as string}</p>
                  {(list as Note[]).slice(0, 5).map((n) => (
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
            {!live.length && !critical.length && !mine.length && <p className="px-3 py-6 text-center text-white/60">Nothing needs you right now.</p>}
          </div>
          <div className="grid grid-cols-2 gap-2 border-t border-white/10 p-3">
            {isAdmin
              ? <button onClick={() => goto("staff")} className="fx-soft h-10 rounded-full bg-white/12 text-[13px] font-semibold hover:bg-white/18">Manage staff</button>
              : <button onClick={() => goto("approvals")} className="fx-soft h-10 rounded-full bg-white/12 text-[13px] font-semibold hover:bg-white/18">Approvals</button>}
            <button onClick={() => goto("notifications")} className="fx-primary h-10 rounded-full bg-white text-[13px] font-semibold text-black hover:bg-white/90">All notifications</button>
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
  const isAdmin = h.user.role === "admin";
  useEffect(() => setTheme(readTheme()), []);
  useEffect(() => {
    if (theme !== "system") return;
    const m = window.matchMedia("(prefers-color-scheme: dark)");
    const f = () => applyTheme("system");
    m.addEventListener("change", f);
    return () => m.removeEventListener("change", f);
  }, [theme]);
  const pick = (t: ThemePref) => {
    setTheme(t); applyTheme(t);
    toast(t === "system" ? "Appearance follows your device" : `${t === "dark" ? "Dark" : "Light"} appearance on`, "info", { icon: t === "dark" ? "dark_mode" : t === "light" ? "light_mode" : "contrast" });
  };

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
              <button key={k} onClick={() => pick(k)} aria-pressed={theme === k} className={cx("fx-toggle flex h-12 flex-col items-center justify-center gap-0.5 rounded-[8px] text-[11px] font-semibold",
                theme === k ? "bg-seg text-ink shadow-[0_1px_3px_rgb(0_0_0/0.12)]" : "text-muted hover:text-ink")}>
                <Icon name={icon} size={18} fill={theme === k} />{label}
              </button>
            ))}
          </div>
        </MenuSection>
        {h.user.work_types.length > 1 && (
          <MenuSection title={isAdmin ? "Open a role's page" : "Work type"}>
            <div className="max-h-64 overflow-y-auto scrollbar-thin">
              {h.user.work_types.map((w) => (
                <MenuItem key={w.role} icon={w.icon} label={w.display_name} checked={h.role === w.role}
                  onClick={() => { if (w.role !== h.role) h.switchWorkType(w.role); }} />
              ))}
            </div>
          </MenuSection>
        )}
        <MenuSection>
          {isAdmin && <MenuItem icon="manage_accounts" label="Staff" onClick={() => h.go("staff")} />}
          <MenuItem icon="keyboard" label="Help and shortcuts" detail="/" onClick={openHelp} />
          <MenuItem icon="logout" label="Sign out" destructive onClick={h.signOut} />
        </MenuSection>
        {!isAdmin && <p className="px-3 pb-2 text-[11.5px] text-faint">Need a new password? Ask your administrator.</p>}
      </Menu>
    </>
  );
}

// ---------------------------------------------------------------- layout controls
// Three slots around the page. Each panel picks one slot; a slot holds one panel. Picking a taken slot swaps the two
// panels (or hides the other one when it can't go where this one was), and a toast says what happened, with Undo.
function SlotMap() {
  const { layout } = useHeal();
  const cell = (slot: Slot, cls: string) => {
    const p = layout.slots[slot];
    return (
      <div key={`${slot}-${p}`} className={cx("grid place-items-center rounded-[7px] text-[10px] font-semibold transition-colors", cls,
        p ? "bg-primary/14 text-primary morph-in" : "border border-dashed border-line-strong text-faint")}>
        {p ? <span className="flex flex-col items-center gap-0.5"><Icon name={PANEL[p].icon} size={16} />{PANEL[p].label.split(" ")[0]}</span> : "Empty"}
      </div>
    );
  };
  return (
    <div className="mx-2 mb-2 grid h-[112px] grid-cols-[64px_1fr_64px] grid-rows-[1fr_40px] gap-1 rounded-[12px] bg-well p-1.5">
      {cell("left", "row-span-2")}
      <div className="grid place-items-center rounded-[7px] bg-surface text-[10px] font-medium text-faint">Your page</div>
      {cell("right", "row-span-2")}
      {cell("bottom", "")}
    </div>
  );
}

function LayoutControls() {
  const { layout, movePanel, resetLayout } = useHeal();
  const mod = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl+";
  const keys: Record<PanelId, string> = { nav: `${mod}B`, work: `${mod}J`, liaison: mod === "⌘" ? "⌘⌥B" : "Ctrl+Alt+B" };
  return (
    <Menu label="Layout" width={380} trigger={(open) => (
      <span className={cx("fx-icon hidden h-8 w-8 place-items-center rounded-lg md:grid", open ? "bg-primary/12 text-primary" : "text-muted hover:bg-well hover:text-ink")}>
        <Icon name="dashboard_customize" size={18} />
      </span>
    )}>
      <MenuSection title="Show">
        <SlotMap />
        <div className="space-y-1.5 px-2 pb-2">
          {(Object.keys(PANEL) as PanelId[]).map((p) => {
            const at = slotOf(layout, p);
            return (
              <div key={p} className="flex items-center gap-2">
                <span className="flex min-w-0 flex-1 items-center gap-2 text-[13px] font-medium">
                  <Icon name={PANEL[p].icon} size={17} className="text-muted" />
                  <span className="truncate">{PANEL[p].label}</span>
                  <Kbd className="ml-0">{keys[p]}</Kbd>
                </span>
                <div role="radiogroup" aria-label={`Where ${PANEL[p].label} sits`} className="inline-flex rounded-[9px] bg-well p-0.5">
                  {([null, "left", "bottom", "right"] as (Slot | null)[]).map((slot) => {
                    const fits = slot === null || PANEL[p].fits.includes(slot);
                    const taken = slot && layout.slots[slot] && layout.slots[slot] !== p ? layout.slots[slot] : null;
                    const on = at === slot;
                    return (
                      <button key={slot ?? "off"} role="radio" aria-checked={on} disabled={!fits}
                        title={!fits ? `${PANEL[p].label} can't sit at the bottom` : slot === null ? "Hide" : taken ? `Swap with ${PANEL[taken].label.toLowerCase()}` : `Put it on the ${slot}`}
                        onClick={() => movePanel(p, slot)}
                        className={cx("fx-toggle relative grid h-7 w-8 place-items-center rounded-[7px] disabled:opacity-25",
                          on ? "bg-seg text-primary shadow-[0_1px_3px_rgb(0_0_0/0.12)]" : "text-muted hover:text-ink")}>
                        <Icon name={slot === null ? "visibility_off" : slot === "left" ? "left_panel_open" : slot === "right" ? "right_panel_open" : "bottom_panel_open"} size={16} fill={on} />
                        {taken && !on && <span className="absolute top-1 right-1 h-1.5 w-1.5 rounded-full bg-sys-orange" />}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
          <p className="pt-1 text-[11px] leading-4 text-faint">One panel per side. Picking a side that is taken (orange dot) swaps the two.</p>
        </div>
      </MenuSection>
      <MenuSection>
        <MenuItem icon="restart_alt" label="Reset layout" onClick={resetLayout} />
      </MenuSection>
    </Menu>
  );
}

export function Header() {
  const { go } = useHeal();
  return (
    <header className="material relative z-40 grid h-14 shrink-0 grid-cols-[1fr_auto_1fr] items-center gap-3 border-b border-line/70 px-3 md:px-5">
      <div className="flex min-w-0 items-center gap-4">
        <button onClick={() => go("home")} aria-label="Home" className="fx-icon heartbeat-hover"><Logo /></button>
        <PatientSearch />
      </div>
      <Island />
      <div className="flex items-center justify-end gap-1.5">
        <button onClick={openHelp} aria-label="Help and shortcuts" title="Help and shortcuts (/)"
          className="fx-icon hidden h-8 items-center gap-1.5 rounded-lg px-2 text-muted transition-colors hover:bg-well hover:text-ink md:flex">
          <Icon name="help" size={18} /><Kbd className="ml-0">/</Kbd>
        </button>
        <LayoutControls />
        <AccountMenu />
      </div>
    </header>
  );
}
