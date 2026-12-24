"use client";
// Handover checklist: what you must not walk out of a shift still carrying. Ticked off as you go, saved per
// person, per role and per day in this browser.
//
// There used to be a hardcoded list for each of twenty roles and each staff group: forty-odd invented tasks,
// two of them near-duplicates of each other for the same person ("Check agents are running" against "Check
// every agent is running"). HEAL does not know what a dialysis nurse has to get through this afternoon, and a
// list that only sounds as if it does is worse than none. What is left is the handover itself: the same four
// items for everyone, each about work HEAL actually holds — sign-offs, jobs, and the people you are worried
// about. Anything role-specific belongs to the department's own policy, not to this browser.
import { useCallback, useSyncExternalStore } from "react";

const ITEMS = [
  "Take handover",
  "Sign what is waiting for you",
  "Finish or hand over your open jobs",
  "Hand over anyone you are worried about",
];

export const shiftItems = (_role?: string, _group?: string | null) => ITEMS;

// The reader's own day, not the UTC one: before 08:00 in Kuala Lumpur toISOString() still says yesterday,
// which quietly emptied the checklist people had already ticked.
const today = () => new Date().toLocaleDateString("en-CA");
const keyOf = (user: string, role: string) => `heal.shift.${user}.${role}.${today()}`;
const listeners = new Set<() => void>();
const cache = new Map<string, string>();

function read(k: string): string {
  if (!cache.has(k)) { let v = "[]"; try { v = localStorage.getItem(k) ?? "[]"; } catch {} cache.set(k, v); }
  return cache.get(k)!;
}

export function useShift(user: string, role: string, group?: string | null) {
  const k = keyOf(user, role);
  const raw = useSyncExternalStore((cb) => { listeners.add(cb); return () => listeners.delete(cb); }, () => read(k), () => "[]");
  const done: number[] = JSON.parse(raw);
  const items = shiftItems(role, group);
  const toggle = useCallback((i: number) => {
    const cur: number[] = JSON.parse(read(k));
    const next = cur.includes(i) ? cur.filter((x) => x !== i) : [...cur, i];
    const v = JSON.stringify(next);
    cache.set(k, v);
    try { localStorage.setItem(k, v); } catch {}
    listeners.forEach((l) => l());
  }, [k]);
  return { items, done, toggle, progress: items.length ? done.filter((i) => i < items.length).length / items.length : 0 };
}
