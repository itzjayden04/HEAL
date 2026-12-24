"use client";
// The sign-in picture: a medicine rides through HEAL's three checks. The first passes and a person signs for it; the
// next is stopped at the allergy gate and set aside. Drawn by scripts/build-checkline.mjs. Everything on screen is a
// function of one clock, so it can be paused anywhere and never drifts. It rests when hidden, off screen or paused,
// and people who ask for less motion get the still that matters: the unsafe medicine, stopped.
import { useEffect, useRef, useState } from "react";
import { ART, ART_CSS, GATES, ISO, SIGN } from "./checkline.art";
import { Icon } from "./ui";

// One object, kept outside: React redraws the picture whenever it is handed a new one, which would undo every move.
const HTML = { __html: ART };
const LOOP = 15.2;
const STILL = 11.6;
type Key = [number, number];
const SAFE: Key[] = [[0, -170], [1, GATES[0]], [1.5, GATES[0]], [2.3, GATES[1]], [2.8, GATES[1]], [3.6, GATES[2]], [4.1, GATES[2]], [5.1, 111], [6.9, 111], [7.7, 152]];
const BAD: Key[] = [[7.4, -170], [8.4, GATES[0]], [8.9, GATES[0]], [9.7, GATES[1]], [10.2, GATES[1]], [10.9, 5]];
const clamp = (v: number) => Math.max(0, Math.min(1, v));
const ease = (u: number) => (u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2);
const over = (t: number, a: number, b: number) => ease(clamp((t - a) / (b - a)));
function along(keys: Key[], t: number) {
  if (t <= keys[0][0]) return keys[0][1];
  for (let i = 1; i < keys.length; i++) if (t < keys[i][0]) return keys[i - 1][1] + (keys[i][1] - keys[i - 1][1]) * over(t, keys[i - 1][0], keys[i][0]);
  return keys[keys.length - 1][1];
}
const put = (x: number, y: number, z: number) =>
  `translate(${(x * ISO.x[0] + y * ISO.y[0] + z * ISO.z[0]).toFixed(2)} ${(x * ISO.x[1] + y * ISO.y[1] + z * ISO.z[1]).toFixed(2)})`;

function says(t: number): [string, string, string] {
  if (t < 7.3) {
    return ["Paracetamol", t < 1.5 ? "Checking genes" : t < 2.8 ? "Checking kidneys" : t < 4.1 ? "Checking allergies" : t < 6.3 ? "Waiting for a signature" : "Signed by a doctor", t < 6.3 ? "" : "ok"];
  }
  return ["Amoxicillin", t < 8.9 ? "Checking genes" : t < 10.2 ? "Checking kidneys" : t < 10.9 ? "Checking allergies" : "Stopped: penicillin allergy", t < 10.9 ? "" : "stop"];
}

export default function Checkline() {
  const box = useRef<HTMLDivElement>(null);
  const clock = useRef(0);
  const [paused, setPaused] = useState(false);
  const [still, setStill] = useState(false);
  const [say, setSay] = useState(says(0));

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const part = (n: string) => el.querySelector<SVGGElement>(`[data-p="${n}"]`)!;
    const safe = part("safe"), bad = part("unsafe"), arm = part("arm"), seams = part("seams"), sign = part("sign"), pen = part("pen"), behind = part("behind"), front = part("front");
    const lamps = GATES.map((_, i) => part(`lamp${i}`));
    let said = "";
    const draw = (t: number) => {
      const sx = along(SAFE, t), bx = along(BAD, t);
      safe.setAttribute("transform", put(sx, 0, 14));
      safe.style.opacity = String(t < 7.7 ? clamp(t / 0.35) * clamp((7.7 - t) / 0.35) : 0);
      const aside = over(t, 12, 12.8);
      bad.setAttribute("transform", put(bx + aside * 1, aside * 63, 14 - 11 * Math.pow(clamp((aside - 0.55) / 0.45), 2)));
      bad.style.opacity = String(clamp((t - 7.4) / 0.35) * clamp((LOOP - t) / 0.4));
      // Past the edge of the belt it is nearer to us than the gates, so it is painted after them.
      const home = aside > 0.4 ? front : behind;
      if (bad.parentNode !== home) home.appendChild(bad);
      const down = over(t, 10.3, 10.62) * (1 - over(t, 14.2, 14.8));
      arm.setAttribute("transform", put(0, 0, 36 * (1 - down)));
      seams.setAttribute("transform", put(((t < 7.4 ? sx : bx) + 170) % 14, 0, 0));
      const u = over(t, 5.35, 6.25);
      sign.style.strokeDashoffset = String(1 - u);
      const [px, py] = SIGN[Math.round(u * (SIGN.length - 1))];
      const lift = 1 - over(t, 5.05, 5.35) + over(t, 6.3, 6.7);
      pen.setAttribute("transform", `translate(${(px + lift * 16).toFixed(1)} ${(py - lift * 20).toFixed(1)})`);
      sign.style.opacity = String(1 - over(t, 7.4, 7.9));
      lamps.forEach((l, i) => {
        const a = t < 7.3 ? SAFE[1 + i * 2][0] : i < 2 ? BAD[1 + i * 2][0] : 10.7;
        const s = t < a - 0.15 ? "idle" : i === 2 && t > 7.3 ? (t < 14.6 ? "stop" : "idle") : t < a + 0.4 ? "scan" : t > (t < 7.3 ? 7 : 14.6) ? "idle" : "ok";
        if (l.dataset.s !== s) l.dataset.s = s;
      });
      const now = says(t), key = now.join();
      if (key !== said) { said = key; setSay(now); }
    };
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)");
    let raf = 0, last = 0, seen = true;
    const tick = (n: number) => {
      clock.current = (clock.current + (last ? Math.min(0.05, (n - last) / 1000) : 0)) % LOOP;
      last = n;
      draw(clock.current);
      raf = requestAnimationFrame(tick);
    };
    const go = () => {
      cancelAnimationFrame(raf); raf = 0; last = 0;
      setStill(calm.matches);
      if (calm.matches) { draw(STILL); return; }
      if (paused || !seen || document.hidden) { draw(clock.current); return; }
      raf = requestAnimationFrame(tick);
    };
    const io = new IntersectionObserver(([e]) => { seen = e.isIntersecting; go(); });
    io.observe(el);
    calm.addEventListener("change", go);
    document.addEventListener("visibilitychange", go);
    go();
    return () => { cancelAnimationFrame(raf); io.disconnect(); calm.removeEventListener("change", go); document.removeEventListener("visibilitychange", go); };
  }, [paused]);

  return (
    <div className="relative">
      <style>{ART_CSS}</style>
      <div ref={box} dangerouslySetInnerHTML={HTML} />
      <div className="mt-2 flex items-center justify-center gap-2">
        <p aria-hidden className="flex h-9 items-center gap-2 rounded-full bg-surface pr-4 pl-3 text-body">
          <span className={`h-2.5 w-2.5 rounded-full transition-colors ${say[2] === "stop" ? "bg-critical" : say[2] === "ok" ? "bg-primary" : "bg-line-strong"}`} />
          <span className="font-semibold">{say[0]}</span>
          <span className={say[2] === "stop" ? "font-semibold text-critical" : "text-muted"}>{say[1]}</span>
        </p>
        {!still && (
          <button type="button" onClick={() => setPaused(!paused)} aria-label={paused ? "Play the picture" : "Pause the picture"}
            className="fx-icon grid h-9 w-9 place-items-center rounded-full text-muted hover:bg-well hover:text-ink">
            <Icon name={paused ? "play_arrow" : "pause"} size={18} fill />
          </button>
        )}
      </div>
    </div>
  );
}
