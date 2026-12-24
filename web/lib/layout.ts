"use client";
// Where the panels sit: three slots around the page (left, right, bottom). Each slot holds at most one panel, so
// the chat and the navigation can never pile up on the same side. Saved per person in this browser.
// There is no longer a way to rearrange this from the interface: the docking controls that used to live in the top
// bar were removed (see components/shell/Header.tsx). Navigation is on the left, Chat opens on the right, the jobs
// panel at the bottom; `place` and `toggle` stay because showing and hiding Chat and the jobs panel still use them.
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
  liaison: { label: "Chat", icon: "forum", fits: ["left", "right", "bottom"] },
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

/*
 * Golden-ratio panel sizes. φ ≈ 1.618: a golden split gives the major part 61.8% (1/φ) and the minor part
 * 38.2% (1/φ²). A docked side panel (Chat, jobs) takes the minor share of the width beside the navigation, so
 * page : panel = φ : 1. The bottom panel takes the minor share of the height under the header. Clamps keep chat
 * lines readable (about 45 to 75 characters) on very small and very wide screens.
 */
export const PHI = (1 + Math.sqrt(5)) / 2;
export const MINOR = 1 / (PHI * PHI);
const NAV_W = 240; // lg:w-60 in Sidebar.tsx
const HEADER_H = 56; // h-14 in Header.tsx
export const LIMITS = { liaison: [340, 480], work: [300, 440], height: [200, 380] } as const;
export type Size = keyof typeof LIMITS;

export function golden(kind: Size): number {
  const w = typeof window === "undefined" ? 1440 : window.innerWidth;
  const h = typeof window === "undefined" ? 900 : window.innerHeight;
  const raw = kind === "height" ? (h - HEADER_H) * MINOR : (w - NAV_W) * MINOR;
  return Math.round(clamp(raw, LIMITS[kind][0], LIMITS[kind][1]));
}

/** While dragging, a size within 14px of the golden size clicks onto it, so the golden split is easy to find again. */
export function snapGolden(kind: Size, v: number): number {
  const g = golden(kind);
  return Math.abs(v - g) <= 14 ? g : v;
}

/** The sizes HEAL shipped with before golden sizing. A saved layout still holding one was never resized by hand. */
const OLD = { liaisonWidth: 380, workWidth: 340, panelHeight: 280 };
function goldenFill(l: Layout, saved: Record<string, unknown>): Layout {
  const pick = (k: keyof typeof OLD, kind: Size) => (typeof saved[k] === "number" && saved[k] !== OLD[k] ? (saved[k] as number) : golden(kind));
  return { ...l, liaisonWidth: pick("liaisonWidth", "liaison"), workWidth: pick("workWidth", "work"), panelHeight: pick("panelHeight", "height") };
}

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
  // Saved layouts from when the top bar could dock panels may still hold the jobs panel in a slot. Nothing shows
  // it again once it is closed, so it would be a panel a person could only lose. Its three lists are on the
  // My agent page (Team jobs, To sign, Activity) and the Task list page, so nothing is out of reach.
  const slots = { ...l.slots };
  for (const s of SLOTS) if (slots[s] === "work") slots[s] = null;
  return { ...l, slots };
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
    const l: Layout = goldenFill({ ...base, ...migrate(saved) }, saved);
    // On phones and tablets Chat and the jobs panel slide over the page, so they start closed whatever the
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
    setState(goldenFill(DEFAULT_LAYOUT, {}));
    toast("Layout reset", "info", { detail: "Panels are back to golden-ratio sizes" });
  }, [key]);

  // No ⌘B / ⌘J / ⌘⌥B here any more. Those three bound the scarcest keys in the app to moving furniture, and the
  // shortcut list a clinician was shown was four parts search and panel layout. The keys now belong to the
  // sign-off queue (J, K, Enter, Esc — see components/shell/focus.ts); Chat has a labelled button in the top bar.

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
