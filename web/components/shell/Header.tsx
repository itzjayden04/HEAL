"use client";
// Top bar: search on the left; the status island and the Open Chat button in the middle; the greeting and the
// account menu on the right. No logo here: the bar is for work.
// The island replaces separate bells and counters: it shows the one thing that matters most right now,
// and opens into everything that needs you plus an at-a-glance row of rings.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { askLiaison } from "./LiaisonDrawer";
import { patch } from "@/lib/api";
import { PANEL, type PanelId, type Slot, slotOf } from "@/lib/layout";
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
      {!compact && <span className="hidden text-[17px] font-bold tracking-[-0.03em] sm:inline">HEAL</span>}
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
  const usesFormulary = (h.manifest?.manifest.nav ?? []).some((n) => n.id === "formulary") || (h.manifest?.manifest.tools ?? []).includes("pharmacy.suggest_dose");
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
      <label className={cx("flex h-9 min-w-0 flex-1 items-center gap-2 rounded-[10px] bg-well px-2.5 text-muted transition-all focus-within:bg-surface focus-within:shadow-card focus-within:ring-2 focus-within:ring-primary/25")}>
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
              <p className="mt-1 text-[12px] text-muted">Ask HEAL below, or try a patient name, MRN, bed (3A-02) or page.</p>
            </div>
          )}
          {groups.map((g) => (
            <section key={g.kind} className="pb-1">
              <p className="flex items-center justify-between px-3 pt-2 pb-1 text-[11px] font-semibold uppercase tracking-[0.06em] text-faint">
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
                        <span className="mt-0.5 grid grid-cols-[repeat(auto-fit,minmax(90px,1fr))] gap-x-3 text-[11.5px]">
                          {hit.facts.slice(0, 4).map(([k, v]) => (
                            <span key={k} className="min-w-0 truncate"><span className="text-faint">{k} </span><span className="text-ink-2">{v}</span></span>
                          ))}
                        </span>
                      ) : hit.hint && <span className="block truncate text-[12px] text-muted">{hit.hint}</span>}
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
                  <span className="block truncate text-[12px] text-muted">Olive answers, checks a medicine, or routes it to the right team</span>
                </span>
                {at === flat.length && <Icon name="keyboard_return" size={16} className="shrink-0 text-faint" />}
              </button>
            </section>
          )}
          {total > 0 && <p className="border-t border-line/70 px-3 pt-2 pb-1 text-[11px] text-faint">↑ ↓ to move · Enter to open or ask · Esc to close</p>}
        </div>
      )}
    </div>
    </>
  );
}

// ---------------------------------------------------------------- dynamic island
// Live progress for the role you are working as (see focus.ts). Collapsed, it is one quiet line: a progress ring for
// the role's main measure and the most important live item. Open, it shows the job in progress, three progress bars
// and a short list of what needs you. Nothing else: notifications have their own page.
const SEEN_KEY = "heal.notes.seen";

function Island() {
  const h = useHeal();
  const isAdmin = h.role === "admin";
  const { data: audit } = useApi<AuditEntry[]>(`/api/activity?limit=40&t=${h.approvals.length}-${h.tasks.length}`);
  const [open, setOpen] = useState(false);
  const [seen, setSeen] = useState(0);
  const [tick, setTick] = useState(0);
  const [busy, setBusy] = useState<number | null>(null);
  const { data: staff } = useApi<StaffStats>(isAdmin ? `/api/staff/stats?t=${Math.floor(tick / 8)}` : null);
  const close = useCallback(() => setOpen(false), []);
  const ref = useClickAway(close, open);
  const shift = useShift(h.user.username, h.role, h.manifest?.manifest.group);
  useEffect(() => { try { setSeen(Number(localStorage.getItem(SEEN_KEY) ?? 0)); } catch {} }, []);
  useEffect(() => { const i = setInterval(() => setTick((x) => x + 1), 5000); return () => clearInterval(i); }, []);

  const focus = focusFor(h, { progress: shift.progress, done: shift.done.filter((i) => i < shift.items.length).length, total: shift.items.length }, staff);
  const notes = buildNotes(h, audit ?? []);
  // Safety blocks go to the people who can act on them: the doctor who would sign, pharmacy and the administrator.
  const critical = notes.filter((n) => n.kind === "critical" && (["pharmacist", "admin"].includes(h.role)
    || h.approvals.find((a) => a.id === n.approvalId)?.required_role === h.role));
  const mine = notes.filter((n) => n.kind === "approval");
  const unread = [...critical, ...mine].filter((n) => +new Date(n.ts) > seen).length;
  const live = critical.length && !focus.live.some((l) => l.pulse)
    ? [{ icon: "gpp_bad", text: critical[0].title, tone: "var(--c-red)", pulse: true, go: "notifications" } as Live, ...focus.live] : focus.live;
  const item: Live = live.length ? live[tick % live.length] : { icon: "check_circle", text: "All clear", tone: "var(--c-green)" };
  const main = focus.gauges[0];
  const bars = focus.gauges.slice(0, 3);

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
  // One list of what needs you: safety blocks and sign-offs first, then the role's live items. No repeats.
  const needs = [
    ...[...critical, ...mine].slice(0, 3).map((n) => ({ key: `n${n.id}`, icon: n.icon, text: n.title, sub: n.body, tone: n.kind === "critical" ? "var(--c-red)" : "var(--c-orange)", onClick: () => openNote(n) })),
    ...live.filter((l) => !l.pulse || !critical.length).map((l, i) => ({ key: `l${i}`, icon: l.icon, text: l.text, sub: undefined as string | undefined, tone: l.tone, onClick: () => goto(l.go, l.param) })),
  ].slice(0, 4);

  return (
    <div ref={ref} className="relative flex justify-center">
      <button onClick={() => { setOpen(!open); if (!open) markRead(); }} aria-expanded={open} aria-label={`${focus.title}: ${item.text}. Open live progress`}
        className="glass-pill liquid-bubble relative flex h-9 max-w-[min(380px,56vw)] items-center gap-2 rounded-full py-1 pr-3 pl-1 text-ink">
        {main ? <Ring value={main.value} color={main.color} size={28} stroke={3} icon={main.icon} />
          : <span className="grid h-7 w-7 place-items-center"><Icon name="check_circle" size={17} fill /></span>}
        <span key={item.text} className="flex min-w-0 items-center gap-1.5 animate-rise">
          {item.pulse && <span className="h-1.5 w-1.5 shrink-0 animate-pulse-ring rounded-full" style={{ background: item.tone }} />}
          <span className="truncate text-[12.5px] font-medium">{item.text}</span>
        </span>
        {unread > 0 && <span className="grid h-5 min-w-5 shrink-0 place-items-center rounded-full bg-sys-orange px-1 text-[10.5px] font-bold text-white tnum">{unread}</span>}
      </button>

      {open && (
        <div className="fixed inset-x-3 top-14 z-50 mx-auto max-w-[400px] overflow-hidden rounded-[24px] glass text-ink sm:absolute sm:inset-x-auto sm:top-11 sm:w-[400px] animate-island">
          <div className="flex items-baseline justify-between gap-3 px-5 pt-4">
            <p className="truncate text-[14px] font-semibold">{focus.title}</p>
            <p className="shrink-0 text-[11.5px] text-muted">{h.manifest?.display_name}</p>
          </div>

          {focus.now.length > 0 && (
            <div className="mx-3 mt-3 space-y-1.5">
              {focus.now.slice(0, 2).map((n) => (
                <div key={n.task.id} className="flex items-center gap-3 rounded-2xl bg-ink/6 px-3 py-2">
                  <span className="h-2 w-2 shrink-0 rounded-full bg-sys-green animate-pulse-ring" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-medium">{n.task.title}</span>
                    <span className="block truncate text-[11.5px] text-muted">{duration(minutesSince(n.since))}{n.patient ? ` · ${n.patient}` : ""}</span>
                  </span>
                  <button disabled={busy === n.task.id} onClick={() => finish(n.task.id)} className="fx-primary h-7 rounded-full bg-ink px-3 text-[12px] font-semibold text-canvas disabled:opacity-50">Done</button>
                </div>
              ))}
            </div>
          )}

          <div className="space-y-2.5 px-5 pt-4 pb-4">
            {bars.map((g) => (
              <button key={g.key} onClick={() => goto(g.go)} disabled={!g.go} className="group block w-full text-left">
                <span className="flex items-baseline justify-between text-[12px]">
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
                  <span className="block truncate text-[13px]">{n.text}</span>
                  {n.sub && <span className="block truncate text-[11.5px] text-muted">{n.sub}</span>}
                </span>
                <Icon name="chevron_right" size={16} className="text-faint" />
              </button>
            )) : <p className="px-3 py-4 text-center text-[13px] text-muted">Nothing needs you right now.</p>}
          </div>

          <div className="flex items-center gap-2 border-t border-ink/10 p-3">
            <button onClick={() => goto(isAdmin ? "staff" : "tasks")} className="fx-primary h-9 flex-1 rounded-full bg-ink text-[13px] font-semibold text-canvas hover:bg-ink/90">
              {isAdmin ? "Manage staff" : "Open my jobs"}
            </button>
            <button onClick={() => goto("notifications")} className="fx-soft h-9 rounded-full px-4 text-[13px] font-medium text-ink-2 hover:bg-ink/8 hover:text-ink">All updates</button>
          </div>
        </div>
      )}
    </div>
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
                  {keys[p] && <Kbd className="ml-0">{keys[p]}</Kbd>}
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

// VS Code-style toggles: show or hide what sits at the bottom and on the right, next to the layout menu.
function PanelToggles() {
  const { layout, togglePanel } = useHeal();
  const btn = (p: PanelId, icon: string, label: string) => {
    const at = slotOf(layout, p);
    const on = at !== null;
    const glyph = on ? (at === "bottom" ? "bottom_panel_open" : at === "left" ? "left_panel_open" : "right_panel_open") : icon;
    return (
      <button key={p} onClick={() => togglePanel(p)} aria-pressed={on} title={`${on ? "Hide" : "Show"} ${label.toLowerCase()}`}
        className={cx("fx-icon hidden h-8 w-8 place-items-center rounded-lg md:grid", on ? "text-primary hover:bg-primary/10" : "text-muted hover:bg-well hover:text-ink")}>
        <Icon name={glyph} size={18} fill={on} />
      </button>
    );
  };
  return <>{btn("nav", "left_panel_close", "Navigation")}{btn("work", "bottom_panel_close", "Jobs panel")}{btn("liaison", "right_panel_close", "Chat")}</>;
}

// ---------------------------------------------------------------- open chat
// The one way into Chat, in the middle of the bar next to the island. It always wears the mascot.
function OpenAgent() {
  const { liaisonOpen, toggleLiaison } = useHeal();
  return (
    <button onClick={toggleLiaison} aria-pressed={liaisonOpen} title={liaisonOpen ? "Close Chat (Ctrl+Alt+B)" : "Open Chat (Ctrl+Alt+B)"}
      className={cx("fx-soft flex h-9 shrink-0 items-center gap-2 rounded-full pr-3 pl-1 text-[13px] font-semibold transition-colors",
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
      <Menu label="Account" width={280} trigger={(open) => (
        <span className={cx("flex items-center gap-2 rounded-full py-1 pr-1 pl-3 transition-colors hover:bg-well", open && "bg-well")}>
          <span className="hidden max-w-[180px] truncate text-[13px] text-ink-2 xl:block">Hello, <span className="font-semibold text-ink">{helloName(h.user.display_name, h.user.role)}</span></span>
          <Avatar name={h.persona.name} size={30} />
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
        {!isAdmin && <p className="px-3 pb-2 text-[11.5px] text-faint">Need a new password? Ask your administrator.</p>}
      </Menu>
    </>
  );
}

/** "Hello, Admin" for the administrator; otherwise the name on the account, without a title. */
function helloName(name: string, accountRole: string) {
  if (accountRole === "admin") return "Admin";
  return name.replace(/^(Dr|Mr|Ms|Mrs)\.?\s+/i, "").split(/\s+/).slice(0, 2).join(" ");
}

export function Header() {
  return (
    <header className="glass-bar relative z-40 grid h-14 shrink-0 grid-cols-[1fr_auto_1fr] items-center gap-3 border-b border-line/70 px-3 md:px-5">
      <div className="flex min-w-0 items-center"><WorkspaceSearch /></div>
      <div className="flex items-center gap-2"><Island /><OpenAgent /></div>
      <div className="flex items-center justify-end gap-0.5"><PanelToggles /><LayoutControls /><span className="mx-1 hidden h-5 w-px bg-line md:block" /><AccountMenu /></div>
    </header>
  );
}
