"use client";
// Small motion helpers shared by every screen. The CSS lives in app/globals.css (section "motion").
import { useEffect, useLayoutEffect, useRef, useState } from "react";

const EASE = "cubic-bezier(0.2, 0.8, 0.2, 1)";
/** The device asks for less motion, or the person picked Calm under Customise. */
export const reduced = () => typeof window !== "undefined"
  && (document.documentElement.dataset.motion === "calm" || window.matchMedia("(prefers-reduced-motion: reduce)").matches);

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

const INK = `<svg class="ink" viewBox="0 0 120 34" width="96" height="27" fill="none" aria-hidden="true"><path pathLength="1" d="M4 24c8-16 15-22 18-18 4 5-9 22-5 23 5 1 12-19 16-18 3 1-4 14 0 14 5 0 8-13 12-12 3 1-2 11 2 11 5 0 7-10 11-9 3 1 0 8 4 8 8 0 18-9 54-13"/></svg>`;

// Where the marker was when it last left each group.
const glideFrom = new WeakMap<Element, { x: number; y: number; w: number; h: number }>();
const placeIn = (box: Element, el: Element) => {
  const b = box.getBoundingClientRect(), r = el.getBoundingClientRect();
  return { x: r.left - b.left + box.scrollLeft, y: r.top - b.top + box.scrollTop, w: r.width, h: r.height };
};

/** The mark behind the chosen tab, segment or menu row. Render it inside the active item only, and put
 *  `data-glide` and `isolate` on the group: when the choice moves, the mark slides over from the last one. */
export function Glide({ className = "" }: { className?: string }) {
  const el = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const me = el.current;
    const box = me?.closest("[data-glide]");
    if (!me || !box) return;
    const a = glideFrom.get(box);
    const b = placeIn(box, me);
    if (a && a.w && b.w && !reduced()) {
      me.animate([
        { transform: `translate(${a.x - b.x}px, ${a.y - b.y}px)`, width: `${a.w}px`, height: `${a.h}px` },
        { transform: "none", width: `${b.w}px`, height: `${b.h}px` },
      ], { duration: 260, easing: EASE });
    }
    return () => { glideFrom.set(box, placeIn(box, me)); };
  }, []);
  return <span ref={el} aria-hidden className={`glide pointer-events-none absolute z-[-1] ${className}`} />;
}

/** Pops once when `on` changes, never when it first appears. */
export function Bump({ on, className = "", children }: { on: unknown; className?: string; children: React.ReactNode }) {
  const el = useRef<HTMLSpanElement>(null);
  const was = useRef(on);
  useEffect(() => {
    if (was.current === on) return;
    was.current = on;
    if (!reduced()) el.current?.animate([{ transform: "scale(1)" }, { transform: "scale(1.25)" }, { transform: "scale(1)" }], { duration: 300, easing: EASE });
  }, [on]);
  return <span ref={el} className={`inline-flex ${className}`}>{children}</span>;
}

/** A picture of something that has just left the page, so it can be seen leaving. It cannot be pressed, focused,
 *  read out or found by id. */
function ghostOf(el: HTMLElement) {
  const g = el.cloneNode(true) as HTMLElement;
  g.inert = true;
  g.setAttribute("aria-hidden", "true");
  g.setAttribute("data-ghost", "");
  delete g.dataset.settle;
  for (const n of [g, ...g.querySelectorAll<HTMLElement>("[id],[role]")]) {
    if (n.closest("svg")) continue; // a drawing points at its own colours by id
    n.removeAttribute("id");
    n.removeAttribute("role");
  }
  return g;
}

/** Sheets close the way they opened. The real sheet is gone at once; only its picture slides away. */
export function useSheetExit(root: React.RefObject<HTMLElement | null>, open: boolean) {
  useLayoutEffect(() => {
    const el = root.current;
    if (!open || !el) return;
    return () => {
      const at = [...el.querySelectorAll<HTMLElement>("*")].map((n) => n.scrollTop);
      queueMicrotask(() => {
        if (el.isConnected || reduced()) return;
        const g = ghostOf(el);
        g.style.overflow = "hidden";
        g.style.zIndex = "49"; // under a sheet that opens in its place
        document.body.appendChild(g);
        g.querySelectorAll<HTMLElement>("*").forEach((n, i) => { if (at[i]) n.scrollTop = at[i]; });
        const [back, panel] = [g.children[0], g.children[1]];
        const wide = window.matchMedia("(min-width: 768px)").matches;
        const o = { duration: 200, easing: "cubic-bezier(0.32, 0.72, 0, 1)", fill: "forwards" as const };
        back?.animate([{ opacity: 1 }, { opacity: 0 }], o);
        // Solid all the way out: fading it would lay its words over the page behind.
        panel?.animate([{ transform: "none" }, { transform: wide ? "translateX(calc(100% + 24px))" : "translateY(100%)" }], o);
        setTimeout(() => g.remove(), 210);
      });
    };
  }, [open, root]);
}

/**
 * A queue that closes up when an item leaves it. Put the ref on a `relative` list and `data-settle={id}` on each
 * item, with one child inside: the item keeps its real place (so scrolling to it stays right) and the child moves.
 * `stamp` says what happened to the item that left, from the record, and its card shows that before it goes.
 * Nothing can be pressed while cards are moving, so a press meant for one order never lands on the next.
 */
export function useSettle<T extends HTMLElement>(scope: string, stamp: (id: string) => { text: string; icon: string; tone: string; ink?: boolean } | null) {
  const box = useRef<T>(null);
  const lock = useRef<ReturnType<typeof setTimeout>>(undefined);
  const was = useRef<{ scope: string; at: Map<string, { top: number; h: number; el: HTMLElement }> }>({ scope, at: new Map() });
  useLayoutEffect(() => {
    const list = box.current;
    const at = new Map<string, { top: number; h: number; el: HTMLElement }>();
    for (const el of list ? [...list.children] as HTMLElement[] : []) {
      if (el.dataset.settle) at.set(el.dataset.settle, { top: el.offsetTop, h: el.offsetHeight, el });
    }
    const old = was.current;
    was.current = { scope, at };
    if (!list || old.scope !== scope || !old.at.size || reduced()) return;
    const left = [...old.at].filter(([id]) => !at.has(id));
    if (!left.length) return;
    let hold = 0;
    for (const [id, o] of left) {
      const said = stamp(id);
      if (!said) continue;
      hold = 340;
      const g = ghostOf(o.el);
      Object.assign(g.style, { position: "absolute", left: "0", right: "0", top: `${o.top}px`, height: `${o.h}px`, margin: "0", zIndex: "2" });
      const mark = document.createElement("div");
      mark.className = `settle-stamp ${said.tone}`;
      const icon = document.createElement("span");
      icon.className = "icon icon-fill";
      icon.textContent = said.icon;
      mark.append(icon, said.text);
      if (said.ink) mark.insertAdjacentHTML("beforeend", INK); // a signature writes itself under the word
      g.append(mark);
      list.append(g);
      g.animate([
        { opacity: 1, transform: "none", offset: 0 }, { opacity: 1, transform: "none", offset: 0.64, easing: "cubic-bezier(0.32, 0.72, 0, 1)" },
        { opacity: 0, transform: "translateX(36px)", offset: 1 },
      ], { duration: 540, fill: "forwards" });
      setTimeout(() => g.remove(), 550);
    }
    list.style.pointerEvents = "none";
    clearTimeout(lock.current);
    lock.current = setTimeout(() => { list.style.pointerEvents = ""; }, hold + 260);
    for (const [id, n] of at) {
      const o = old.at.get(id);
      const inner = n.el.firstElementChild;
      if (o && inner && o.top !== n.top) {
        inner.animate([{ transform: `translateY(${o.top - n.top}px)` }, { transform: "none" }], { duration: 260, delay: hold, easing: EASE, fill: "backwards" });
      }
    }
  });
  return box;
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

/** The queue is finished: a tick draws itself and a few dots fly out, once. */
export function AllDone({ size = 72 }: { size?: number }) {
  const dots = ["var(--h-blue)", "var(--h-violet)", "var(--h-mint)", "var(--h-magenta)", "var(--h-indigo)", "var(--h-teal)", "var(--h-blue)", "var(--h-violet)"];
  return (
    <span className="all-done relative inline-grid place-items-center" style={{ width: size, height: size }} aria-hidden>
      {dots.map((c, i) => <i key={i} style={{ background: c, ["--a" as string]: `${i * 45 + 12}deg` }} />)}
      <svg viewBox="0 0 48 48" width={size} height={size} fill="none" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="24" cy="24" r="21" pathLength="1" className="draw-line" stroke="var(--c-ok)" strokeWidth="2.5" fill="var(--c-ok-bg)" />
        <path d="M15 25l6.5 6.5L34 18.5" pathLength="1" className="draw-line" stroke="var(--c-ok)" strokeWidth="3.5" style={{ animationDelay: "0.35s", animationDuration: "0.4s" }} />
      </svg>
    </span>
  );
}
