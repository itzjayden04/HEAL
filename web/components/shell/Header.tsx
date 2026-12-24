"use client";
// Top bar: search on the left; the status island and the Open Chat button in the middle; Help, the signer's name
// and the account menu on the right. No logo here: the bar is for work.
// The island replaces separate bells and counters: it shows the one thing that matters most right now,
// and opens into everything that needs you plus an at-a-glance row of rings.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { askLiaison } from "./LiaisonDrawer";
import { patch } from "@/lib/api";
import { duration, minutesSince } from "@/lib/format";
import { useShift } from "@/lib/shift";
import { ROLE_LABEL } from "@/lib/roles";
import { useHeal } from "@/lib/store";
import { applyTheme, readTheme, type ThemePref } from "@/lib/theme";
import { toast } from "@/lib/toast";
import { useApi } from "@/lib/useApi";
import type { AuditEntry, Drug, StaffStats, Tool } from "@/lib/types";
import { Menu, MenuItem, MenuSection, useClickAway } from "../overlay";
import { Mascot } from "../buddy";
import { Avatar, cx, Icon, Kbd, Ring } from "../ui";
import { focusFor, type Live } from "./focus";
import { openHelp } from "./Help";
import { buildNotes, type Note } from "./notifications";
import { type Hit, KIND_TITLE, searchAll } from "./search";

export function Logo({ compact = false }: { compact?: boolean }) {
  return (
    <span className="flex items-center gap-2">
      <span className="grid h-7 w-7 place-items-center rounded-[8px] text-white" style={{ background: "linear-gradient(150deg, var(--c-mint), var(--c-primary) 55%, var(--c-blue))" }}>
        <Icon name="ecg_heart" size={17} fill />
      </span>
      {!compact && <span className="hidden text-heading font-bold tracking-[-0.03em] sm:inline">HEAL</span>}
    </span>
  );
}

// ---------------------------------------------------------------- search
// Searches everything this role can reach (see search.ts): pages, agent actions, patients, beds, jobs, sign-offs, terms.
function WorkspaceSearch() {
  const h = useHeal();
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  // Phones and tablets have no room for the field in the bar: a search button opens it across the top of the screen.
  const [expanded, setExpanded] = useState(false);
  const [at, setAt] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const close = useCallback(() => { setOpen(false); setExpanded(false); }, []);
  const ref = useClickAway(close, open);
  const { data: tools } = useApi<Tool[]>("/api/tools");
  // Only roles whose menu holds the Formulary. Offering medicines to everyone with a dose tool sent an ED
  // physician, a surgeon and others to "This page is not part of your workspace".
  const usesFormulary = (h.manifest?.manifest.nav ?? []).some((n) => n.id === "formulary");
  const { data: drugs } = useApi<Drug[]>(usesFormulary ? "/api/formulary" : null);

  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); input.current?.focus(); setOpen(true); }
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, []);

  const groups = useMemo(() => searchAll(h, tools, q, drugs), [h, tools, q, drugs]);
  const flat = groups.flatMap((g) => g.hits);
  const canAsk = q.trim().length >= 3;
  const total = flat.length + (canAsk ? 1 : 0);
  const ask = () => {
    const text = q.trim();
    setOpen(false); setExpanded(false); setQ(""); input.current?.blur();
    if (!h.liaisonOpen) h.toggleLiaison();
    askLiaison(text);
  };
  useEffect(() => { setAt(0); }, [q]);
  useEffect(() => { list.current?.querySelector(`[data-i="${at}"]`)?.scrollIntoView({ block: "nearest" }); }, [at]);

  const collapse = () => { setOpen(false); setExpanded(false); setQ(""); input.current?.blur(); };
  useEffect(() => { if (expanded) input.current?.focus(); }, [expanded]);

  const pick = (hit: Hit) => {
    setOpen(false); setExpanded(false); setQ(""); input.current?.blur();
    if (hit.term) { openHelp(); return; }
    if (hit.go) h.go(hit.go[0], hit.go[1]);
  };

  let i = -1;
  return (
    <>
    <button aria-label="Search" onClick={() => { setExpanded(true); setOpen(true); }}
      className="fx-icon grid h-9 w-9 place-items-center rounded-full text-muted hover:bg-well hover:text-ink lg:hidden">
      <Icon name="search" size={21} />
    </button>
    <div ref={ref} className={cx("relative w-full max-w-[360px]", expanded
      ? "max-lg:fixed max-lg:inset-x-0 max-lg:top-0 max-lg:z-50 max-lg:flex max-lg:h-14 max-lg:max-w-none max-lg:items-center max-lg:gap-2 max-lg:border-b max-lg:border-line/70 max-lg:bg-canvas max-lg:px-3 max-lg:animate-rise"
      : "hidden lg:block")}>
      <label className={cx("focus-ring flex h-9 min-w-0 flex-1 items-center gap-2 rounded-[10px] bg-well px-2.5 text-muted transition-all focus-within:bg-surface focus-within:shadow-card")}>
        <Icon name="search" size={18} />
        <input ref={input} value={q} onChange={(e) => { setQ(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)}
          aria-label="Search pages, actions, patients, beds and jobs" role="combobox" aria-expanded={open && !!q} aria-controls="search-results"
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") { e.preventDefault(); setAt((a) => Math.min(total - 1, a + 1)); }
            else if (e.key === "ArrowUp") { e.preventDefault(); setAt((a) => Math.max(0, a - 1)); }
            else if (e.key === "Enter" && flat[at]) pick(flat[at]);
            else if (e.key === "Enter" && canAsk && at === flat.length) ask();
            else if (e.key === "Escape") { if (expanded) collapse(); else { setOpen(false); input.current?.blur(); } }
          }}
          placeholder="Search, or ask HEAL a question…" className="min-w-0 flex-1 bg-transparent text-body text-ink outline-none placeholder:text-faint" />
        {q ? <button aria-label="Clear search" onClick={() => { setQ(""); input.current?.focus(); }} className="fx-icon grid h-5 w-5 place-items-center rounded-full text-faint hover:text-ink"><Icon name="close" size={15} /></button>
          : <Kbd>⌘K</Kbd>}
      </label>
      {expanded && <button onClick={collapse} className="shrink-0 px-1 text-body font-medium text-primary lg:hidden">Cancel</button>}
      {open && q.trim() && (
        <div id="search-results" ref={list} role="listbox"
          className="glass absolute top-11 left-0 z-50 max-h-[min(70dvh,560px)] w-[min(600px,calc(100vw-2rem))] max-lg:top-[60px] max-lg:left-2 max-lg:w-[min(600px,calc(100vw-1rem))] overflow-y-auto rounded-2xl p-1.5 shadow-float animate-island scrollbar-thin">
          {!flat.length && (
            <div className="px-4 py-6 text-center">
              <p className="font-medium">No page or record matches “{q}”</p>
              <p className="mt-1 text-caption text-muted">Try a name, MRN, bed or page.</p>
            </div>
          )}
          {groups.map((g) => (
            <section key={g.kind} className="pb-1">
              <p className="flex items-center justify-between px-3 pt-2 pb-1 text-caption font-semibold uppercase tracking-[0.06em] text-faint">
                {KIND_TITLE[g.kind]}<span className="tnum">{g.hits.length}</span>
              </p>
              {g.hits.map((hit) => {
                i += 1; const me = i;
                return (
                  <button key={hit.id} data-i={me} role="option" aria-selected={at === me} onMouseEnter={() => setAt(me)} onClick={() => pick(hit)}
                    className={cx("flex w-full items-center gap-3 rounded-[11px] px-3 py-2 text-left transition-colors", at === me ? "bg-primary/12" : "hover:bg-ink/[0.04]")}>
                    {hit.kind === "patient" ? <Avatar name={hit.label} size={30} />
                      : <span className="grid h-[30px] w-[30px] shrink-0 place-items-center rounded-[9px] bg-well text-muted"><Icon name={hit.icon} size={17} /></span>}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{hit.label}</span>
                      {hit.facts ? (
                        <span className="mt-0.5 grid grid-cols-[repeat(auto-fit,minmax(90px,1fr))] gap-x-3 text-caption">
                          {hit.facts.slice(0, 4).map(([k, v]) => (
                            <span key={k} className="min-w-0 truncate"><span className="text-faint">{k} </span><span className="text-ink-2">{v}</span></span>
                          ))}
                        </span>
                      ) : hit.hint && <span className="block truncate text-caption text-muted">{hit.hint}</span>}
                    </span>
                    {at === me && <Icon name="keyboard_return" size={16} className="shrink-0 text-faint" />}
                  </button>
                );
              })}
            </section>
          ))}
          {canAsk && (
            <section className="border-t border-line/70 pt-1.5 pb-1">
              <button data-i={flat.length} role="option" aria-selected={at === flat.length} onMouseEnter={() => setAt(flat.length)} onClick={ask}
                className={cx("flex w-full items-center gap-3 rounded-[11px] px-3 py-2 text-left transition-colors", at === flat.length ? "bg-primary/12" : "hover:bg-ink/[0.04]")}>
                <span className="grid h-[30px] w-[30px] shrink-0 place-items-center rounded-[9px] bg-primary text-on-primary"><Icon name="auto_awesome" size={17} /></span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">Ask HEAL: “{q.trim()}”</span>
                  <span className="block truncate text-caption text-muted">Ask Olive</span>
                </span>
                {at === flat.length && <Icon name="keyboard_return" size={16} className="shrink-0 text-faint" />}
              </button>
            </section>
          )}
          {total > 0 && <p className="border-t border-line/70 px-3 pt-2 pb-1 text-caption text-faint">↑ ↓ to move · Enter to open or ask · Esc to close</p>}
        </div>
      )}
    </div>
    </>
  );
}

// ---------------------------------------------------------------- dynamic island
// Live progress for the role you are working as (see focus.ts). Collapsed, it is one line: a progress ring for the
// role's main measure, the single most urgent item, and a chevron saying there is more behind it. Open, it shows
// the job in progress, three progress bars and a short list of what needs you.
// It used to carry four unlabelled channels at once — ring, a count inside the sentence, "+2 more behind this"
// and an unread badge — in a 200px pill that truncated to the bare numbers on a phone. The unread count belongs
// on the Inbox tab, which already shows it, so the pill now carries one number: the one in the sentence.

function Island() {
  const h = useHeal();
  const isAdmin = h.role === "admin";
  const { data: audit } = useApi<AuditEntry[]>(`/api/activity?limit=40&t=${h.approvals.length}-${h.tasks.length}`);
  const [open, setOpen] = useState(false);
  const [tick, setTick] = useState(0);
  const [busy, setBusy] = useState<number | null>(null);
  const { data: staff } = useApi<StaffStats>(isAdmin ? `/api/staff/stats?t=${Math.floor(tick / 8)}` : null);
  const close = useCallback(() => setOpen(false), []);
  const ref = useClickAway(close, open);
  const shift = useShift(h.user.username, h.role, h.manifest?.manifest.group);
  useEffect(() => { const i = setInterval(() => setTick((x) => x + 1), 5000); return () => clearInterval(i); }, []);

  const focus = focusFor(h, { progress: shift.progress, done: shift.done.filter((i) => i < shift.items.length).length, total: shift.items.length }, staff);
  const notes = buildNotes(h, audit ?? []);
  // Safety blocks go to the people who can act on them: the doctor who would sign, pharmacy and the administrator.
  const critical = notes.filter((n) => n.kind === "critical" && (["pharmacist", "admin"].includes(h.role)
    || h.approvals.find((a) => a.id === n.approvalId)?.required_role === h.role));
  const mine = notes.filter((n) => n.kind === "approval");
  const live = critical.length && !focus.live.some((l) => l.pulse)
    ? [{ icon: "gpp_bad", text: critical[0].title, tone: "var(--c-red)", pulse: true, go: "notifications" } as Live, ...focus.live] : focus.live;
  // The island used to cycle through these every 5 seconds, so "unsafe medicine blocked" scrolled away on its
  // own and moving text failed WCAG 2.2.2. It now holds the first one, which is already the most urgent
  // (a safety block, then whatever the role's focus puts first), and says how many others are behind it.
  const item: Live = live[0] ?? { icon: "check_circle", text: "All clear", tone: "var(--c-green)" };
  const main = focus.gauges[0];
  const bars = focus.gauges.slice(0, 3);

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
  // One list of what needs you: safety blocks and sign-offs first, then the role's live items. No repeats.
  const needs = [
    ...[...critical, ...mine].slice(0, 3).map((n) => ({ key: `n${n.id}`, icon: n.icon, text: n.title, sub: n.body, tone: n.kind === "critical" ? "var(--c-red)" : "var(--c-orange)", onClick: () => openNote(n) })),
    ...live.filter((l) => !l.pulse || !critical.length).map((l, i) => ({ key: `l${i}`, icon: l.icon, text: l.text, sub: undefined as string | undefined, tone: l.tone, onClick: () => goto(l.go, l.param) })),
  ].slice(0, 4);

  return (
    <div ref={ref} className="relative flex min-w-0 flex-1 justify-center md:flex-none">
      <button onClick={() => setOpen(!open)} aria-expanded={open} aria-label={`${focus.title}: ${item.text}. Open live progress`}
        className="glass-pill liquid-bubble relative flex h-9 w-full items-center gap-2 rounded-full py-1 pr-2 pl-1 text-ink md:w-auto md:max-w-[380px]">
        {main ? <Ring value={main.value} color={main.color} size={28} stroke={3} icon={main.icon} />
          : <span className="grid h-7 w-7 place-items-center"><Icon name="check_circle" size={17} fill /></span>}
        <span key={item.text} className="flex min-w-0 flex-1 items-center gap-1.5 animate-rise">
          {item.pulse && <span className="h-1.5 w-1.5 shrink-0 animate-pulse-ring rounded-full" style={{ background: item.tone }} />}
          <span className="truncate text-left text-body font-medium">{item.text}</span>
        </span>
        <Icon name="chevron_right" size={16} className="shrink-0 text-faint" />
      </button>

      {open && (
        <div className="fixed inset-x-3 top-14 z-50 mx-auto max-w-[400px] overflow-hidden rounded-[24px] glass text-ink sm:absolute sm:inset-x-auto sm:top-11 sm:w-[400px] animate-island">
          <div className="flex items-baseline justify-between gap-3 px-5 pt-4">
            <p className="truncate text-body font-semibold">{focus.title}</p>
            <p className="shrink-0 text-caption text-muted">{h.manifest?.display_name}</p>
          </div>

          {focus.now.length > 0 && (
            <div className="mx-3 mt-3 space-y-1.5">
              {focus.now.slice(0, 2).map((n) => (
                <div key={n.task.id} className="flex items-center gap-3 rounded-2xl bg-ink/6 px-3 py-2">
                  <span className="h-2 w-2 shrink-0 rounded-full bg-sys-green animate-pulse-ring" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-body font-medium">{n.task.title}</span>
                    <span className="block truncate text-caption text-muted">{duration(minutesSince(n.since))}{n.patient ? ` · ${n.patient}` : ""}</span>
                  </span>
                  <button disabled={busy === n.task.id} onClick={() => finish(n.task.id)} className="fx-primary h-7 rounded-full bg-ink px-3 text-caption font-semibold text-canvas disabled:opacity-50">Done</button>
                </div>
              ))}
            </div>
          )}

          <div className="space-y-2.5 px-5 pt-4 pb-4">
            {bars.map((g) => (
              <button key={g.key} onClick={() => goto(g.go)} disabled={!g.go} className="group block w-full text-left">
                <span className="flex items-baseline justify-between text-caption">
                  <span className="font-medium text-ink-2 group-hover:text-ink">{g.label}</span>
                  <span className="text-muted tnum">{g.text}</span>
                </span>
                <span className="mt-1 block h-1 overflow-hidden rounded-full bg-ink/10">
                  <span className="block h-full rounded-full transition-[width] duration-700" style={{ width: `${Math.round(Math.max(0, Math.min(1, g.value)) * 100)}%`, background: g.color }} />
                </span>
              </button>
            ))}
          </div>

          <div className="border-t border-ink/10 px-2 py-2">
            {needs.length ? needs.map((n) => (
              <button key={n.key} onClick={n.onClick} className="flex w-full items-center gap-3 rounded-2xl px-3 py-2 text-left hover:bg-ink/6">
                <span style={{ color: n.tone }}><Icon name={n.icon} size={18} fill /></span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-body">{n.text}</span>
                  {n.sub && <span className="block truncate text-caption text-muted">{n.sub}</span>}
                </span>
                <Icon name="chevron_right" size={16} className="text-faint" />
              </button>
            )) : <p className="px-3 py-4 text-center text-body text-muted">Nothing needs you right now.</p>}
          </div>

          <div className="flex items-center gap-2 border-t border-ink/10 p-3">
            <button onClick={() => goto(isAdmin ? "staff" : "tasks")} className="fx-primary h-9 flex-1 rounded-full bg-ink text-body font-semibold text-canvas hover:bg-ink/90">
              {isAdmin ? "Manage staff" : "Open my jobs"}
            </button>
            <button onClick={() => goto("notifications")} className="fx-soft h-9 rounded-full px-4 text-body font-medium text-ink-2 hover:bg-ink/8 hover:text-ink">All updates</button>
          </div>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- REMOVED: panel docking
// The bar used to carry a VS Code-style docking system: a slot map, three left/bottom/right radio groups,
// ⌘B / ⌘J / ⌘⌥B and "Reset layout", reached through four icon-only buttons whose glyphs differed only by fill.
// It held permanent prime space in the top bar of a prescribing-safety app. Nobody docks panels at 3am; they
// sign medicines. The space went to the two things that were missing from the bar: a way into Help, and the
// name of the person whose signature is about to go on a prescription.
// Chat still opens and closes — see OpenAgent below — and the panels still sit in slots (lib/layout.ts), which
// is now a fixed arrangement rather than something to configure.

// ---------------------------------------------------------------- help
// Help was reachable only by pressing "/", through the account menu, or through the phone's More sheet: three
// ways, none of them visible. A labelled button is the fourth and the only one a new nurse will find.
function HelpButton() {
  return (
    <button onClick={openHelp} aria-label="Help and glossary" title="Help, shortcuts and glossary (press /)"
      className="fx-soft flex h-9 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-body font-medium text-ink-2 hover:bg-well hover:text-ink">
      <Icon name="help" size={19} />
      <span className="hidden lg:inline">Help</span>
    </button>
  );
}

// ---------------------------------------------------------------- open chat
// The one way into Chat, in the middle of the bar next to the island, and the only panel control left in the bar.
// It always wears the mascot and always says what it does.
function OpenAgent() {
  const { liaisonOpen, toggleLiaison } = useHeal();
  return (
    <button onClick={toggleLiaison} aria-pressed={liaisonOpen} title={liaisonOpen ? "Close Chat" : "Open Chat"}
      className={cx("fx-soft flex h-9 shrink-0 items-center gap-2 rounded-full pr-3 pl-1 text-body font-semibold transition-colors",
        liaisonOpen ? "bg-primary text-on-primary" : "bg-well text-ink hover:bg-line")}>
      <Mascot size={28} />
      <span className="hidden sm:inline">{liaisonOpen ? "Close Chat" : "Open Chat"}</span>
    </button>
  );
}

// ---------------------------------------------------------------- account menu
function AccountMenu() {
  const h = useHeal();
  const [theme, setTheme] = useState<ThemePref>("light");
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
      {/* The name, not a greeting. HEAL puts this person's signature on prescriptions, and an administrator can be
          working as someone else; who is signing has to be readable without opening a menu. It appears from the
          medium breakpoint up, where "Hello, …" only appeared at xl. */}
      <Menu label="Account" width={280} trigger={(open) => (
        <span className={cx("flex items-center gap-2 rounded-full py-1 pr-1 pl-2.5 transition-colors hover:bg-well", open && "bg-well")}>
          <span className="hidden min-w-0 flex-col items-end leading-tight md:flex">
            <span className="max-w-[160px] truncate text-body font-semibold text-ink">{h.user.display_name}</span>
            {h.persona.title !== h.user.display_name && <span className="max-w-[160px] truncate text-caption text-muted">{h.persona.title}</span>}
          </span>
          <Avatar name={h.persona.name} size={30} />
        </span>
      )}>
        <div className="flex items-center gap-3 px-2.5 pt-2 pb-3">
          <Avatar name={h.persona.name} size={42} />
          <div className="min-w-0">
            <p className="truncate text-title font-semibold">{h.user.display_name}</p>
            <p className="truncate text-caption text-muted">@{h.user.username}{h.persona.title !== h.user.display_name ? ` · ${h.persona.title}` : ""}</p>
          </div>
        </div>
        <MenuSection title="Appearance">
          <div className="mx-1.5 mb-1 grid grid-cols-3 gap-1 rounded-[11px] bg-well p-1">
            {([["light", "light_mode", "Light"], ["dark", "dark_mode", "Dark"], ["system", "contrast", "Auto"]] as const).map(([k, icon, label]) => (
              <button key={k} onClick={() => pick(k)} aria-pressed={theme === k} className={cx("fx-toggle flex h-12 flex-col items-center justify-center gap-0.5 rounded-[8px] text-caption font-semibold",
                theme === k ? "bg-seg text-ink shadow-[0_1px_3px_rgb(0_0_0/0.12)]" : "text-muted hover:text-ink")}>
                <Icon name={icon} size={18} fill={theme === k} />{label}
              </button>
            ))}
          </div>
        </MenuSection>
        {isAdmin && h.role !== "admin" && (
          <MenuSection>
            <MenuItem icon="admin_panel_settings" label="Back to admin" detail={`Viewing as ${ROLE_LABEL[h.role]}`} onClick={() => h.switchWorkType("admin")} />
          </MenuSection>
        )}
        {!isAdmin && h.user.work_types.length > 1 && (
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
          <MenuItem icon="help" label="Help and shortcuts" detail="/" onClick={openHelp} />
          <MenuItem icon="logout" label="Sign out" destructive onClick={h.signOut} />
        </MenuSection>
        {!isAdmin && <p className="px-3 pb-2 text-caption text-faint">Need a new password? Ask your administrator.</p>}
      </Menu>
    </>
  );
}

export function Header() {
  return (
    <header className="glass-bar relative z-40 flex h-14 shrink-0 items-center gap-2 border-b border-line/70 px-3 md:grid md:grid-cols-[1fr_auto_1fr] md:gap-3 md:px-5">
      {/* No skip link here: app/page.tsx puts one ahead of this header, which is earlier in the tab order and
          clears the whole workspace menu. Two would make a keyboard user press Tab twice for one jump. */}
      <div className="flex shrink-0 items-center md:min-w-0 md:flex-1"><WorkspaceSearch /></div>
      <div className="flex min-w-0 flex-1 items-center gap-2 md:flex-none"><Island /><OpenAgent /></div>
      <div className="flex shrink-0 items-center justify-end gap-1 md:flex-1">
        <HelpButton />
        <span className="mx-0.5 hidden h-5 w-px bg-line md:block" />
        <AccountMenu />
      </div>
    </header>
  );
}
