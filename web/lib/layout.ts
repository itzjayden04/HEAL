"use client";
// Workbench layout, VS Code style: a navigation side bar, the Liaison panel and a bottom panel, each of which can be
// shown or hidden and moved. Saved per person in this browser.
import { useCallback, useEffect, useState } from "react";

export type Side = "left" | "right";
export type Dock = "left" | "right" | "bottom";
export type PanelTab = "liaison" | "activity" | "drafts" | "jobs";

export interface Layout {
  nav: boolean;
  navSide: Side;
  liaison: boolean;
  liaisonDock: Dock;
  liaisonWidth: number;
  panel: boolean;
  panelHeight: number;
  panelTab: PanelTab;
}

export const DEFAULT_LAYOUT: Layout = {
  nav: true, navSide: "left", liaison: false, liaisonDock: "right", liaisonWidth: 380,
  panel: false, panelHeight: 280, panelTab: "jobs",
};

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export function useLayout(username: string) {
  const key = `heal.layout.${username}`;
  const [layout, setState] = useState<Layout>(DEFAULT_LAYOUT);

  useEffect(() => {
    let saved: Partial<Layout> = {};
    try { saved = JSON.parse(localStorage.getItem(key) || "{}"); } catch {}
    setState({ ...DEFAULT_LAYOUT, liaison: window.innerWidth >= 1600, ...saved });
  }, [key]);

  const setLayout = useCallback((change: Partial<Layout> | ((l: Layout) => Partial<Layout>)) => {
    setState((prev) => {
      const next = { ...prev, ...(typeof change === "function" ? change(prev) : change) };
      try { localStorage.setItem(key, JSON.stringify(next)); } catch {}
      return next;
    });
  }, [key]);

  const reset = useCallback(() => {
    try { localStorage.removeItem(key); } catch {}
    setState(DEFAULT_LAYOUT);
  }, [key]);

  // Keyboard shortcuts, as in VS Code: Ctrl/Cmd+B navigation, Ctrl/Cmd+J panel, Ctrl/Cmd+Alt+B Liaison.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.shiftKey) return;
      const k = e.code;
      if (k === "KeyB" && e.altKey) { e.preventDefault(); setLayout((l) => toggleLiaison(l)); }
      else if (k === "KeyB") { e.preventDefault(); setLayout((l) => ({ nav: !l.nav })); }
      else if (k === "KeyJ") { e.preventDefault(); setLayout((l) => ({ panel: !l.panel })); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [setLayout]);

  return { layout, setLayout, reset };
}

/** Liaison docked at the bottom lives as a tab of the panel, so showing it means showing the panel on that tab. */
export function toggleLiaison(l: Layout): Partial<Layout> {
  if (l.liaisonDock === "bottom") {
    const showing = l.panel && l.panelTab === "liaison";
    return { panel: !showing, panelTab: "liaison", liaison: !showing };
  }
  return { liaison: !l.liaison };
}

export function liaisonVisible(l: Layout) {
  return l.liaisonDock === "bottom" ? l.panel && l.panelTab === "liaison" : l.liaison;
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
