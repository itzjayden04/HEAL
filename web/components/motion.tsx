"use client";
// Small motion helpers shared by every screen. The CSS lives in app/globals.css (section "motion").
import { useEffect, useRef, useState } from "react";

const reduced = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Mounted once in the root layout: a ripple from the pointer on every fx-primary, fx-soft and fx-danger button. */
export function Ripples() {
  useEffect(() => {
    const down = (e: PointerEvent) => {
      if (reduced() || e.button !== 0) return;
      const el = (e.target as HTMLElement | null)?.closest<HTMLElement>(".fx-primary, .fx-soft, .fx-danger");
      if (!el || (el as HTMLButtonElement).disabled) return;
      const box = el.getBoundingClientRect();
      const dot = document.createElement("span");
      dot.className = "fx-ripple";
      dot.style.left = `${e.clientX - box.left}px`;
      dot.style.top = `${e.clientY - box.top}px`;
      dot.style.setProperty("--r", String(Math.ceil((Math.hypot(box.width, box.height) * 2) / 12)));
      el.appendChild(dot);
      setTimeout(() => dot.remove(), 600);
    };
    document.addEventListener("pointerdown", down);
    return () => document.removeEventListener("pointerdown", down);
  }, []);
  return null;
}

/** A number that counts up to its value, and flashes when it changes later. Anything that is not a number shows as is. */
export function Count({ value, className = "" }: { value: React.ReactNode; className?: string }) {
  const target = typeof value === "number" ? value : null;
  const [shown, setShown] = useState<number>(0);
  const [flash, setFlash] = useState(0);
  const from = useRef(0);
  const first = useRef(true);
  useEffect(() => {
    if (target == null) return;
    if (reduced()) { setShown(target); return; }
    const start = performance.now();
    const a = from.current;
    const ms = first.current ? 700 : 400;
    if (!first.current && a !== target) setFlash((f) => f + 1);
    first.current = false;
    let raf = 0;
    const step = (t: number) => {
      const k = Math.min(1, (t - start) / ms);
      const eased = 1 - Math.pow(1 - k, 3);
      setShown(Math.round(a + (target - a) * eased));
      if (k < 1) raf = requestAnimationFrame(step);
      else from.current = target;
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [target]);
  if (target == null) return <span className={className}>{value}</span>;
  return <span key={flash} className={`${flash ? "flash rounded-md" : ""} ${className}`}>{shown}</span>;
}

/** Parts of a "12/40" value counted separately, so occupancy-style numbers animate too. */
export function CountText({ value }: { value: React.ReactNode }) {
  if (typeof value !== "string") return <Count value={value} />;
  const m = value.match(/^(\d+)(\/|%)(\d+)?$/);
  if (!m) return <>{value}</>;
  return <><Count value={Number(m[1])} />{m[2]}{m[3] && <Count value={Number(m[3])} />}</>;
}
