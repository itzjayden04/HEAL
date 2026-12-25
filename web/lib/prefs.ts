"use client";
// How HEAL looks for one person in this browser: accent colour, text size, spacing, motion, and the menu.
// Each choice is one data attribute on <html>; app/globals.css (section "personal look") does the rest, and the
// script in lib/theme.ts applies them before the first paint. Light and dark live in lib/theme.ts.
// The safety colours (red, amber, green) are not here on purpose: nobody can recolour a warning.
import { useCallback, useSyncExternalStore } from "react";
import { LOOK_KEY } from "./theme";

export interface Look {
  accent: "aqua" | "indigo" | "violet" | "berry" | "slate";
  text: "small" | "normal" | "large";
  density: "compact" | "normal" | "roomy";
  motion: "full" | "calm";
  menu: "wide" | "slim";
  icons: "colour" | "plain";
}
export const DEFAULT_LOOK: Look = { accent: "aqua", text: "normal", density: "normal", motion: "full", menu: "wide", icons: "colour" };

/** What each choice may be. A saved value that is not in the list falls back to the default. */
const VALUES: { [K in keyof Look]: Look[K][] } = {
  accent: ["aqua", "indigo", "violet", "berry", "slate"], text: ["small", "normal", "large"], density: ["compact", "normal", "roomy"],
  motion: ["full", "calm"], menu: ["wide", "slim"], icons: ["colour", "plain"],
};

const listeners = new Set<() => void>();
let held: Look | null = null;

function read(): Look {
  if (held) return held;
  let saved: Record<string, unknown> = {};
  try { saved = JSON.parse(localStorage.getItem(LOOK_KEY) || "{}") ?? {}; } catch {}
  const look = { ...DEFAULT_LOOK };
  for (const k of Object.keys(VALUES) as (keyof Look)[]) {
    if ((VALUES[k] as unknown[]).includes(saved[k])) Object.assign(look, { [k]: saved[k] });
  }
  held = look;
  return look;
}

function write(look: Look) {
  held = look;
  for (const [k, v] of Object.entries(look)) document.documentElement.dataset[k] = v;
  try { localStorage.setItem(LOOK_KEY, JSON.stringify(look)); } catch {}
  listeners.forEach((f) => f());
}

export function useLook() {
  const look = useSyncExternalStore((f) => { listeners.add(f); return () => { listeners.delete(f); }; }, read, () => DEFAULT_LOOK);
  const set = useCallback((change: Partial<Look>) => write({ ...read(), ...change }), []);
  return { look, set };
}
