"use client";
// Workbench layout: three slots around the page (left, right, bottom). Each slot holds at most one panel, so the
// chat and the navigation can never pile up on the same side. Moving a panel into a taken slot swaps the two
// when the other panel fits where this one was; otherwise the other panel is hidden. Saved per person in this browser.
import { useCallback, useEffect, useRef, useState } from "react";
import { readDevice } from "./device";
import { toast } from "./toast";

export type Slot = "left" | "right" | "bottom";
export type PanelId = "nav" | "liaison" | "work";
export type PanelTab = "jobs" | "drafts" | "activity";
/** Kept for older imports: the sides a vertical panel can sit on. */
export type Side = "left" | "right";

export const PANEL: Record<PanelId, { label: string; icon: string; fits: Slot[] }> = {
  nav: { label: "Navigation", icon: "side_navigation", fits: ["left", "right"] },
  liaison: { label: "Liaison chat", icon: "hub", fits: ["left", "right", "bottom"] },
  work: { label: "Jobs panel", icon: "inbox", fits: ["left", "right", "bottom"] },
};
export const SLOTS: Slot[] = ["left", "bottom", "right"];

export interface Layout {
  slots: Record<Slot, PanelId | null>;
  /** Where each panel goes back to when it is shown again. */
  home: Record<PanelId, Slot>;
  liaisonWidth: number;
  workWidth: number;
  panelHeight: number;
  panelTab: PanelTab;
}

export const DEFAULT_LAYOUT: Layout = {
  slots: { left: "nav", right: null, bottom: null },
  home: { nav: "left", liaison: "right", work: "bottom" },
  liaisonWidth: 380, workWidth: 340, panelHeight: 280, panelTab: "jobs",
};

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export const slotOf = (l: Layout, p: PanelId): Slot | null => SLOTS.find((s) => l.slots[s] === p) ?? null;
export const shown = (l: Layout, p: PanelId) => slotOf(l, p) !== null;

/** Put panel `p` in `to` (null hides it). Returns the new layout and a sentence saying what moved. */
export function place(l: Layout, p: PanelId, to: Slot | null): { next: Layout; said: string } {
  const from = slotOf(l, p);
  const slots = { ...l.slots };
  const home = { ...l.home };
  const name = PANEL[p].label;
  if (to === null) {
    if (from) { slots[from] = null; home[p] = from; }
    return { next: { ...l, slots, home }, said: `${name} hidden` };
  }
  if (!PANEL[p].fits.includes(to)) return { next: l, said: `${name} can't sit at the ${to}` };
  if (from === to) return { next: l, said: `${name} is already on the ${to}` };
  const other = slots[to];
  if (from) slots[from] = null;
  slots[to] = p;
  home[p] = to;
  let said = `${name} moved to the ${to}`;
  if (other) {
    if (from && PANEL[other].fits.includes(from)) {
      slots[from] = other; home[other] = from;
      said = `${name} and ${PANEL[other].label.toLowerCase()} swapped places`;
    } else {
      const free = PANEL[other].fits.find((x) => !slots[x]);
      if (free) {
        slots[free] = other; home[other] = free;
        said = `${name} moved to the ${to}. ${PANEL[other].label} moved to the ${free}`;
      } else {
        home[other] = to;
        said = `${name} moved to the ${to}. ${PANEL[other].label} is hidden to make room`;
      }
    }
  }
  return { next: { ...l, slots, home }, said };
}

/** Show or hide a panel. Showing goes back to its last slot, or the first free slot it fits. */
export function toggle(l: Layout, p: PanelId): { next: Layout; said: string } {
  if (shown(l, p)) return place(l, p, null);
  const free = [l.home[p], ...PANEL[p].fits].find((s) => PANEL[p].fits.includes(s) && !l.slots[s]);
  const r = place(l, p, free ?? l.home[p]);
  return { next: r.next, said: free ? `${PANEL[p].label} shown` : r.said };
}

function migrate(saved: Record<string, unknown>): Partial<Layout> {
  if (!saved.slots) return {}; // layouts from before slots: start fresh
  const l = saved as unknown as Layout;
  return l;
}

export function useLayout(username: string) {
  const key = `heal.layout.${username}`;
  // Only a desktop layout is saved. Opening the chat on a phone must not rearrange the person's desktop.
  const store = (l: Layout) => { if (readDevice() === "desktop") try { localStorage.setItem(key, JSON.stringify(l)); } catch {} };
  const [layout, setState] = useState<Layout>(DEFAULT_LAYOUT);
  const current = useRef(layout);
  current.current = layout;

  useEffect(() => {
    let saved: Record<string, unknown> = {};
    try { saved = JSON.parse(localStorage.getItem(key) || "{}"); } catch {}
    const wide = window.innerWidth >= 1600;
    const base: Layout = wide ? { ...DEFAULT_LAYOUT, slots: { ...DEFAULT_LAYOUT.slots, right: "liaison" } } : DEFAULT_LAYOUT;
    const l: Layout = { ...base, ...migrate(saved) };
    // On phones and tablets Liaison and the jobs panel slide over the page, so they start closed whatever the
    // saved desktop layout says. Nothing is written back: the desktop layout stays as it was.
    if (readDevice() !== "desktop") {
      const slots = { ...l.slots };
      for (const s of SLOTS) if (slots[s] === "liaison" || slots[s] === "work") slots[s] = null;
      l.slots = slots;
    }
    setState(l);
  }, [key]);

  const setLayout = useCallback((change: Partial<Layout> | ((l: Layout) => Partial<Layout>)) => {
    setState((prev) => {
      const next = { ...prev, ...(typeof change === "function" ? change(prev) : change) };
      store(next);
      return next;
    });
  }, [key]);

  /** Move or toggle a panel and say what happened in a toast. */
  const apply = useCallback((fn: (l: Layout) => { next: Layout; said: string }) => {
    const prev = current.current;
    const r = fn(prev);
    if (r.next === prev) { toast(r.said, "warn"); return; }
    const save = (l: Layout) => {
      current.current = l;
      setState(l);
      store(l);
    };
    save(r.next);
    if (readDevice() !== "desktop") return; // panels slide over the page here: the panel itself shows what happened
    const [head, ...rest] = r.said.split(". ");
    toast(head, "info", { icon: "dashboard_customize", detail: rest.join(". ") || undefined, action: { label: "Undo", run: () => save(prev) } });
  }, [key]);

  const reset = useCallback(() => {
    try { localStorage.removeItem(key); } catch {}
    setState(DEFAULT_LAYOUT);
    toast("Layout reset", "info");
  }, [key]);

  // Keyboard shortcuts: Ctrl/Cmd+B navigation, Ctrl/Cmd+J jobs panel, Ctrl/Cmd+Alt+B the agent chat.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.shiftKey) return;
      const k = e.code;
      if (k === "KeyB" && e.altKey) { e.preventDefault(); apply((l) => toggle(l, "liaison")); }
      else if (k === "KeyB") { e.preventDefault(); apply((l) => toggle(l, "nav")); }
      else if (k === "KeyJ") { e.preventDefault(); apply((l) => toggle(l, "work")); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [apply]);

  return { layout, setLayout, apply, reset };
}

/** Drag handle for resizing a panel. `axis` x resizes width, y resizes height; `invert` when dragging toward the origin grows it. */
export function startDrag(e: React.PointerEvent, axis: "x" | "y", start: number, invert: boolean, onMove: (v: number) => void) {
  e.preventDefault();
  const origin = axis === "x" ? e.clientX : e.clientY;
  const move = (ev: PointerEvent) => {
    const d = (axis === "x" ? ev.clientX : ev.clientY) - origin;
    onMove(start + (invert ? -d : d));
  };
  const up = () => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    document.body.style.cursor = "";
    document.body.style.userSelect = "";
  };
  document.body.style.cursor = axis === "x" ? "col-resize" : "row-resize";
  document.body.style.userSelect = "none";
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
}
