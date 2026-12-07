"use client";
// Which kind of screen HEAL is on. The layout adapts to it:
//   phone   (under 768px): bottom tab bar, full-screen agent chat, search behind an icon.
//   tablet  (768px up, or touch screens under 1280px): navigation rail stays; Liaison and the jobs panel slide over
//           the page instead of squeezing it.
//   desktop (1280px up, or 1024px up with a mouse): the VS Code-style docked panels, unchanged.
import { useSyncExternalStore } from "react";

export type Device = "phone" | "tablet" | "desktop";

const QUERIES = {
  phone: "(max-width: 767.98px)",
  desktop: "(min-width: 1280px), (min-width: 1024px) and (hover: hover) and (pointer: fine)",
};

export function readDevice(): Device {
  if (typeof window === "undefined" || !window.matchMedia) return "desktop";
  if (window.matchMedia(QUERIES.phone).matches) return "phone";
  return window.matchMedia(QUERIES.desktop).matches ? "desktop" : "tablet";
}

function subscribe(fn: () => void) {
  const lists = Object.values(QUERIES).map((q) => window.matchMedia(q));
  lists.forEach((m) => m.addEventListener("change", fn));
  return () => lists.forEach((m) => m.removeEventListener("change", fn));
}

/** The current device class; updates live when the window is resized or a tablet is rotated. */
export function useDevice(): Device {
  return useSyncExternalStore(subscribe, readDevice, () => "desktop");
}
