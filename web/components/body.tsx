"use client";
// The patient as a picture: where the reason for the visit is, and which organ each reading speaks for.
import { useId, useState } from "react";
import type { Encounter, Patient } from "@/lib/types";
import { bodyAreas } from "@/lib/bodyarea";
import { news, vital, type VitalKey } from "@/lib/vitals";
import { BODY } from "./body.art";
import { cx, Icon, Info } from "./ui";

export type Organ = "all" | "brain" | "lungs" | "heart" | "kidneys";
const ORGANS: { id: Organ; label: string; icon: string; reads: VitalKey[] }[] = [
  { id: "all", label: "Whole body", icon: "accessibility_new", reads: [] },
  { id: "brain", label: "Brain", icon: "neurology", reads: ["gcs", "pain"] },
  { id: "lungs", label: "Lungs", icon: "pulmonology", reads: ["spo2", "rr"] },
  { id: "heart", label: "Heart", icon: "cardiology", reads: ["hr", "sbp"] },
  { id: "kidneys", label: "Kidneys", icon: "nephrology", reads: [] },
];
/** The readings that belong to an organ, for a screen that shows them beside the body. */
export const readsOf = (o: Organ) => ORGANS.find((x) => x.id === o)!.reads;

// Drawn once, in the man's coordinates (middle of the body at x 362). The picture's left is the patient's right.
const ORGAN_ART: Record<Exclude<Organ, "all">, string[]> = {
  brain: ["M362 118c-26-10-46 6-46 26 0 16 10 26 24 28 8 8 34 8 42 0 16-2 26-12 26-28 0-20-20-36-46-26Z"],
  lungs: ["M338 338c-22 2-44 34-54 76-6 28-4 46 8 50 18 4 40-4 50-16 6-30 6-80-4-110Z", "M386 338c22 2 44 34 54 76 6 28 4 46-8 50-12 2-22 0-30-6-2-20-16-28-18-44-4-28-2-56 2-76Z"],
  heart: ["M374 402c-14-14-34-2-30 20 4 22 22 38 42 48 16-10 34-30 32-52-2-20-26-32-44-16Z"],
  kidneys: ["M322 520c-20-4-30 16-28 36 2 18 14 30 26 26 10-4 4-14 2-24-2-12 12-34 0-38Z", "M402 520c20-4 30 16 28 36-2 18-14 30-26 26-10-4-4-14-2-24 2-12-12-34 0-38Z"],
};

interface Call { organ: Organ; x: number; y: number; at: [number, number]; right: boolean; title: string; value: string; bad: boolean; missing: boolean }

export function BodyMap({ p, enc, organ, onOrgan, className = "" }: {
  p: Patient; enc?: Encounter; organ: Organ; onOrgan: (o: Organ) => void; className?: string;
}) {
  const female = p.sex === "F";
  const art = BODY[female ? "F" : "M"];
  const id = useId();
  const v = enc?.vitals ?? {};
  const areas = bodyAreas(enc?.chief_complaint);
  const unsided = areas.some((a) => a.side === "both");
  const lit = new Map<string, Set<"left" | "right">>();
  for (const a of areas) for (const part of a.parts) {
    const s = lit.get(part) ?? new Set();
    if (a.side !== "right") s.add("left");
    if (a.side !== "left") s.add("right");
    lit.set(part, s);
  }
  const off = (k: VitalKey) => v[k] != null && !!vital(k).off(v[k]!);
  const bad = { brain: off("gcs"), lungs: off("spo2") || off("rr"), heart: off("hr") || off("sbp"), kidneys: p.egfr != null && p.egfr < 60 };
  // Into the shared 1300 x 1340 picture, both bodies the same height and centred.
  const place = female ? "translate(368 6) scale(.88)" : "translate(288 -88)";
  const organPlace = female ? "translate(-24 -6) scale(.95 1)" : undefined;
  const calls: Call[] = [
    { organ: "brain", right: false, x: 0, y: 40, at: [622, 70], title: "Brain", value: v.gcs != null ? `GCS ${v.gcs}/15` : "GCS not taken", bad: bad.brain, missing: v.gcs == null },
    { organ: "lungs", right: true, x: 0, y: 190, at: [700, 300], title: "Lungs", value: v.spo2 != null ? `SpO₂ ${v.spo2}%` : "SpO₂ not taken", bad: bad.lungs, missing: v.spo2 == null },
    { organ: "heart", right: false, x: 0, y: 330, at: [668, 344], title: "Heart", value: v.hr != null ? `${v.hr} bpm` : "Not taken", bad: bad.heart, missing: v.hr == null },
    { organ: "kidneys", right: true, x: 0, y: 470, at: [694, 462], title: "Kidneys", value: p.egfr != null ? `eGFR ${p.egfr}` : "Not recorded", bad: bad.kidneys, missing: p.egfr == null },
  ];
  const shape = (d: string, i: number, on: boolean) => <path key={i} d={d} fill={on ? "var(--c-primary)" : `url(#${id}b)`} className={on ? "body-hit" : undefined} />;

  return (
    <figure className={cx("@container relative mx-auto w-full", className)} style={{ aspectRatio: "1300 / 1340", maxWidth: 620 }}
      aria-label={`${p.full_name}: ${areas.length ? areas.map((a) => a.label).join(", ") : "no body area in the reason for the visit"}`}>
      <svg viewBox="0 0 1300 1340" className="absolute inset-0 h-full w-full" aria-hidden>
        <defs>
          <linearGradient id={`${id}b`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="var(--v-body-2)" /><stop offset="1" stopColor="var(--v-body)" /></linearGradient>
          <radialGradient id={`${id}p`}><stop offset="0" stopColor="var(--c-primary)" stopOpacity=".28" /><stop offset="1" stopColor="var(--c-primary)" stopOpacity="0" /></radialGradient>
        </defs>
        {/* the platform */}
        <ellipse cx={650} cy={1262} rx={360} ry={70} fill={`url(#${id}p)`} />
        {[310, 240, 170].map((r, i) => <ellipse key={r} cx={650} cy={1262} rx={r} ry={r * 0.2} fill={i === 2 ? "var(--c-surface)" : "none"} fillOpacity={0.5} stroke="var(--v-body-line)" strokeOpacity={0.35 + i * 0.2} strokeWidth={2} />)}
        <g transform={place}>
          {art.parts.map(([slug, mid, theirRight, theirLeft]) => {
            const s = lit.get(slug);
            return (
              <g key={slug} opacity={organ === "all" || s ? 1 : 0.6}>
                {mid.map((d, i) => shape(d, i, !!s))}
                {theirRight.map((d, i) => shape(d, i, !!s?.has("right")))}
                {theirLeft.map((d, i) => shape(d, i, !!s?.has("left")))}
              </g>
            );
          })}
          <path d={art.outline} fill="none" stroke="var(--v-body-line)" strokeWidth={2.4} />
          <g transform={organPlace}>
            {(Object.keys(ORGAN_ART) as (keyof typeof ORGAN_ART)[]).map((o) => {
              const show = organ === o || (organ === "all" && bad[o]);
              return (
                <g key={o} style={{ transition: "opacity .25s" }} opacity={show ? 1 : organ === "all" ? 0.32 : 0.12}>
                  {ORGAN_ART[o].map((d) => <path key={d} d={d} fill={bad[o] ? "var(--c-critical)" : "var(--v-a)"} fillOpacity={0.86} stroke="var(--c-surface)" strokeWidth={4} />)}
                </g>
              );
            })}
          </g>
        </g>
        {calls.map((c) => {
          const x = c.right ? 1010 : 290, y = c.y + 60;
          return (
            <g key={c.organ} opacity={organ === "all" || organ === c.organ ? 1 : 0.25} stroke={c.bad ? "var(--c-critical)" : "var(--v-body-line)"}>
              <path d={`M${x} ${y}H${c.right ? x - 70 : x + 70}L${c.at[0]} ${c.at[1]}`} fill="none" strokeWidth={2.5} />
              <circle cx={c.at[0]} cy={c.at[1]} r={8} fill="var(--c-surface)" strokeWidth={4} />
            </g>
          );
        })}
      </svg>
      {calls.map((c) => (
        <button key={c.organ} onClick={() => onOrgan(organ === c.organ ? "all" : c.organ)} aria-pressed={organ === c.organ}
          style={{ top: `${(c.y / 1340) * 100}%`, [c.right ? "right" : "left"]: 0, width: "22.3%", minHeight: "9%" }}
          className={cx("paper absolute flex flex-col justify-center rounded-[12px] px-1.5 py-1.5 text-left tracking-tight @min-[30rem]:px-2.5 @min-[30rem]:tracking-normal shadow-card transition-opacity",
            c.bad ? "bg-critical-bg" : "bg-surface", organ === c.organ && "ring-2 ring-primary", organ !== "all" && organ !== c.organ && "opacity-60")}>
          <span className="text-caption text-muted">{c.title}</span>
          <span className={cx("text-caption font-bold leading-4 tnum @min-[30rem]:text-body", c.missing ? "font-medium text-muted" : "whitespace-nowrap", c.bad && "text-critical")}>{c.value}</span>
        </button>
      ))}
      {areas.length > 0 && (
        <figcaption className="paper absolute bottom-[5%] left-0 max-w-[34%] rounded-[12px] bg-surface px-2.5 py-1.5 shadow-card">
          <span className="flex items-center gap-1 text-caption text-muted"><span className="h-2 w-2 shrink-0 rounded-full bg-primary" />Reason for visit</span>
          <span className="block text-caption font-bold @min-[30rem]:text-body">{areas.map((a) => a.label).join(", ")}</span>
          {unsided && <span className="block text-caption text-muted">Side not written down</span>}
        </figcaption>
      )}
    </figure>
  );
}

/** The round buttons that pick an organ. */
export function OrganPicker({ organ, onOrgan, className = "" }: { organ: Organ; onOrgan: (o: Organ) => void; className?: string }) {
  return (
    <div role="group" aria-label="Show an organ" className={cx("flex gap-2", className)}>
      {ORGANS.map((o) => (
        <button key={o.id} onClick={() => onOrgan(o.id)} aria-pressed={organ === o.id} aria-label={o.label} title={o.label}
          className={cx("fx-toggle grid h-10 w-10 coarse:h-11 coarse:w-11 place-items-center rounded-full shadow-card", organ === o.id ? "bg-primary text-on-primary" : "paper bg-surface hover:text-primary")}>
          <Icon name={o.icon} size={20} />
        </button>
      ))}
    </div>
  );
}

/** The body on squared paper, with whose it is and why they came. */
export function BodyStage({ p, enc, organ, onOrgan, title, children, className = "" }: {
  p: Patient; enc?: Encounter; organ: Organ; onOrgan: (o: Organ) => void; title: React.ReactNode; children?: React.ReactNode; className?: string;
}) {
  return (
    <section className={cx("tint tint-fill relative rounded-card shadow-card", className)}>
      <div className="stage-grid flex h-full flex-col rounded-card p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1">{title}</div>
          <Info label="About this picture" below text="The lit area is read from the reason for the visit. Organs turn red when their reading is outside HEAL's limits. A drawing, not a scan." />
        </div>
        <div className="my-3 flex min-h-0 flex-1 items-center"><BodyMap p={p} enc={enc} organ={organ} onOrgan={onOrgan} /></div>
        <div className="flex flex-wrap items-center justify-between gap-3"><OrganPicker organ={organ} onOrgan={onOrgan} />{children}</div>
      </div>
    </section>
  );
}

/** NEWS as a word and a colour, the same steps the ward uses. */
export function newsLook(v: Encounter["vitals"]) {
  const n = news(v);
  return { n, tone: n.score == null ? "neutral" as const : n.score >= 5 ? "critical" as const : n.score >= 3 ? "warn" as const : "ok" as const,
    word: n.score == null ? "No score" : n.score >= 5 ? "High risk" : n.score >= 3 ? "Watch" : "Low risk" };
}
