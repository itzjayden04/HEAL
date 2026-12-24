"use client";
// Small charts drawn by hand: no chart library. Every mark stands for something in the record, the number is always
// written beside it, and hovering or focusing says what it is.
import { useId, useRef, useState } from "react";
import type { Vitals } from "@/lib/types";
import type { VitalSet, VitalSpec } from "@/lib/vitals";
import { cx, Icon } from "./ui";
import { OFF_LOOK, OffNote } from "./genes";

/** One tooltip for a whole chart: any mark inside with `data-tip` shows its words above it. */
export function Tips({ children, className = "", label }: { children: React.ReactNode; className?: string; label?: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [tip, setTip] = useState<{ x: number; y: number; text: string } | null>(null);
  const show = (e: React.SyntheticEvent) => {
    const el = (e.target as Element).closest?.("[data-tip]");
    if (!el || !box.current) return setTip(null);
    const b = box.current.getBoundingClientRect(), r = el.getBoundingClientRect();
    setTip({ x: Math.max(60, Math.min(b.width - 60, r.left + r.width / 2 - b.left)), y: r.top - b.top, text: el.getAttribute("data-tip")! });
  };
  return (
    <div ref={box} role={label ? "group" : undefined} aria-label={label} className={cx("relative", className)} onPointerOver={show} onPointerLeave={() => setTip(null)} onFocus={show} onBlur={() => setTip(null)}>
      {children}
      {tip && (
        <span aria-hidden className="glass-dark pointer-events-none absolute z-30 w-max max-w-[220px] -translate-x-1/2 -translate-y-full rounded-[8px] px-2 py-1 text-center text-caption font-medium text-white"
          style={{ left: tip.x, top: tip.y - 6 }}>{tip.text}</span>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- dots
export interface DotCol { tip: string; dots: number; color?: string; colors?: string[] }
/** One dot is one thing (a bed, a person, half an hour). Columns read left to right, dots stack from the bottom. */
export function DotColumns({ cols, rows = 6, size = 7, label, className = "" }: { cols: DotCol[]; rows?: number; size?: number; label: string; className?: string }) {
  return (
    <Tips className={className}>
      <div role="img" aria-label={label} className="flex items-end justify-between gap-px">
        {cols.map((c, i) => (
          <span key={i} data-tip={c.tip} className="flex min-w-0 flex-1 flex-col-reverse items-center gap-[3px] rounded-[4px] py-0.5 hover:bg-well">
            {Array.from({ length: rows }, (_, r) => {
              const on = r < Math.min(rows, c.dots);
              return <span key={r} className={cx("aspect-square w-full rounded-full", on && "dot-in")}
                style={{ maxWidth: size, background: on ? c.colors?.[r] ?? c.color ?? "var(--v-a)" : "var(--v-track)", animationDelay: on ? `${i * 14}ms` : undefined }} />;
            })}
          </span>
        ))}
      </div>
    </Tips>
  );
}

// ---------------------------------------------------------------- bars
export interface Part { label: string; value: number; color?: string; hatch?: boolean }
/** One bar split into its parts, with a legend that carries the numbers. */
export function StackBar({ parts, height = 28, legend = true, label }: { parts: Part[]; height?: number; legend?: boolean; label: string }) {
  const total = parts.reduce((s, p) => s + p.value, 0);
  return (
    <Tips>
      <div role="img" aria-label={`${label}: ${parts.map((p) => `${p.value} ${p.label.toLowerCase()}`).join(", ")}`} className="grow-x flex w-full gap-0.5" style={{ height }}>
        {parts.filter((p) => p.value > 0).map((p) => (
          <span key={p.label} data-tip={`${p.label}: ${p.value} of ${total}`}
            className={cx("min-w-1.5 rounded-[5px] transition-[flex-grow] duration-500", p.hatch && "hatch")}
            style={{ flexGrow: p.value, flexBasis: 0, backgroundColor: p.color ?? "var(--v-track)" }} />
        ))}
      </div>
      {legend && (
        <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-2">
          {parts.map((p) => (
            <li key={p.label}>
              <span className="flex items-center gap-1.5 text-caption text-muted">
                <span className={cx("h-2.5 w-2.5 rounded-[3px]", p.hatch && "hatch")} style={{ backgroundColor: p.color ?? "var(--v-track)" }} />{p.label}
              </span>
              <span className="block text-title font-bold tnum">{p.value}</span>
            </li>
          ))}
        </ul>
      )}
    </Tips>
  );
}

/** A named bar with a pin at its end and the rest hatched: how much of the whole is there. */
export function PinBar({ label, value, total, color = "var(--v-a)", words, tone, onClick }: {
  label: React.ReactNode; value: number; total: number; color?: string; words: React.ReactNode; tone?: "critical"; onClick?: () => void;
}) {
  const w = total > 0 ? Math.max(0, Math.min(1, value / total)) : 0;
  const fill = tone === "critical" ? "var(--c-critical)" : color;
  const Tag = onClick ? "button" : "div";
  return (
    <Tag onClick={onClick} className={cx("block rounded-[10px] text-left", !onClick && "w-full", onClick && "-mx-2 w-[calc(100%+1rem)] px-2 py-1 hover:bg-well")}>
      <span className="flex items-baseline justify-between gap-3">
        <span className="min-w-0 truncate text-body font-medium">{label}</span>
        <span className={cx("shrink-0 text-caption tnum", tone === "critical" ? "font-semibold text-critical" : "text-muted")}>{words}</span>
      </span>
      <span className="relative mt-1 block h-3.5">
        <span className="hatch absolute inset-0 rounded-[5px]" style={{ backgroundColor: "var(--v-track)" }} />
        <span className="grow-x absolute inset-y-0 left-0 rounded-[5px] transition-[width] duration-500" style={{ width: `${w * 100}%`, background: fill }} />
        {w > 0 && <span className="absolute -inset-y-[3px] w-[3px] -translate-x-1/2 rounded-full bg-ink transition-[left] duration-500" style={{ left: `${w * 100}%` }} />}
      </span>
    </Tag>
  );
}

// ---------------------------------------------------------------- gauge
/** A half circle that fills. For one share of one whole. */
export function HalfGauge({ value, big, small, tone, size = 210 }: { value: number; big: React.ReactNode; small: React.ReactNode; tone?: "warn" | "critical"; size?: number }) {
  const v = Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0));
  const arc = "M 12 100 A 88 88 0 0 1 188 100";
  const color = tone === "critical" ? "var(--c-critical)" : tone === "warn" ? "var(--c-t2-edge)" : "var(--v-a)";
  return (
    <div className="relative mx-auto" style={{ maxWidth: size }}>
      <svg viewBox="0 0 200 108" className="block w-full" aria-hidden>
        <path d={arc} fill="none" stroke="var(--v-track)" strokeWidth={15} strokeLinecap="round" />
        {v > 0 && <path d={arc} fill="none" stroke={color} strokeWidth={15} strokeLinecap="round" pathLength={1} strokeDasharray={`${v} 1`} style={{ transition: "stroke-dasharray .6s var(--ease-out)" }} />}
      </svg>
      <div className="absolute inset-x-0 bottom-0 text-center">
        <p className="text-display-lg font-bold tracking-[-0.03em] tnum">{big}</p>
        <p className="text-caption text-muted">{small}</p>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- lines
const at = (v: number, lo: number, hi: number, size: number, pad: number) => size - pad - ((v - lo) / (hi - lo || 1)) * (size - pad * 2);

/** Two counts an hour over the last day. One axis, both named at the top. */
export function FlowLines({ a, b, from, names }: { a: number[]; b: number[]; from: string; names: [string, string] }) {
  const W = 390, H = 140, top = Math.max(3, ...a, ...b);
  const x = (i: number) => 26 + (i / (a.length - 1)) * (W - 34);
  const y = (v: number) => at(v, 0, top, H, 14);
  const path = (s: number[]) => s.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join("");
  const hour = (i: number) => new Date(+new Date(from) + i * 3_600_000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });
  const sum = (s: number[]) => s.reduce((n, v) => n + v, 0);
  return (
    <Tips>
      <ul className="mb-1 flex gap-4 text-caption text-ink-2">
        {[[names[0], "var(--v-a)", sum(a)], [names[1], "var(--v-b)", sum(b)]].map(([n, c, s]) => (
          <li key={n} className="flex items-center gap-1.5"><span className="h-0.5 w-4 rounded-full" style={{ background: c as string }} />{n} <b className="tnum">{s}</b></li>
        ))}
      </ul>
      <svg viewBox={`0 0 ${W} ${H + 18}`} className="block w-full" role="img" aria-label={`Last 24 hours: ${sum(a)} ${names[0].toLowerCase()}, ${sum(b)} ${names[1].toLowerCase()}`}>
        {[0, top].map((v) => <g key={v}><path d={`M26 ${y(v)}H${W - 8}`} stroke="var(--c-line)" /><text x={18} y={y(v) + 4} textAnchor="end" fontSize={12} fill="var(--c-muted)">{v}</text></g>)}
        <path d={`${path(a)}L${x(a.length - 1)} ${y(0)}L${x(0)} ${y(0)}Z`} fill="var(--v-a)" opacity={0.12} />
        <path d={path(b)} fill="none" stroke="var(--v-b)" strokeWidth={2} strokeLinejoin="round" pathLength={1} className="draw-line" />
        <path d={path(a)} fill="none" stroke="var(--v-a)" strokeWidth={2} strokeLinejoin="round" pathLength={1} className="draw-line" />
        {a.map((v, i) => <rect key={i} data-tip={`${hour(i)}: ${v} in, ${b[i]} out`} x={x(i) - 9} y={0} width={18} height={H} fill="transparent" className="hover:fill-[color-mix(in_srgb,var(--v-a)_14%,transparent)]" />)}
        {[0, 8, 16, 23].map((i) => <text key={i} x={x(i)} y={H + 14} textAnchor={i === 23 ? "end" : i ? "middle" : "start"} fontSize={12} fill="var(--c-muted)">{i === 23 ? "now" : hour(i)}</text>)}
      </svg>
    </Tips>
  );
}

// ---------------------------------------------------------------- vitals
/** One reading against its alert limits. With two or more recorded readings it is a line over time; with one it is a
 *  marker on a scale. It never draws a trend nobody measured. */
export function VitalGraph({ spec, vitals, history = [], big = false, onClick, active }: {
  spec: VitalSpec; vitals: Vitals; history?: VitalSet[]; big?: boolean; onClick?: () => void; active?: boolean;
}) {
  const v = vitals[spec.key];
  const way = v == null ? null : spec.off(v);
  const line = history.filter((h) => h.vitals[spec.key] != null).map((h) => ({ at: h.at, v: h.vitals[spec.key]! }));
  const value = v == null ? "–" : spec.key === "sbp" ? `${v}/${vitals.dbp ?? "–"}` : v;
  const Tag = onClick ? "button" : "div";
  const color = way ? "var(--c-critical)" : "var(--v-a)";
  return (
    <Tag onClick={onClick} aria-pressed={onClick ? active : undefined}
      className={cx("block min-w-0 rounded-[14px] p-3 text-left transition-shadow", way ? "bg-critical-bg" : "bg-surface shadow-card", active && "ring-2 ring-primary")}>
      <span className="flex items-center justify-between gap-1 text-caption text-muted">
        <span className="flex min-w-0 items-center gap-1.5"><Icon name={spec.icon} size={16} className={way ? "text-critical" : "text-primary"} /><span className="truncate">{spec.label}</span></span>
        {way && <Icon name={OFF_LOOK[way].icon} size={14} className="text-critical" />}<OffNote off={way} />
      </span>
      <span className="mt-1 flex items-baseline gap-1 whitespace-nowrap">
        <span className={cx("font-bold tracking-[-0.03em] tnum", big ? "text-display" : "text-heading", way && "text-critical")}>{value}</span>
        <span className="text-caption text-muted">{v == null ? "not taken" : spec.unit}</span>
      </span>
      {v != null && (line.length > 1 ? <Trend spec={spec} line={line} color={color} tall={big} /> : <Meter spec={spec} v={v} color={color} />)}
    </Tag>
  );
}

function Meter({ spec, v, color }: { spec: VitalSpec; v: number; color: string }) {
  const pos = (n: number) => `${Math.max(0, Math.min(1, (n - spec.min) / (spec.max - spec.min))) * 100}%`;
  const lo = pos(spec.lo), hi = pos(spec.hi);
  return (
    <span className="mt-2 block">
      <span className="relative block h-2 rounded-full" style={{ background: "var(--v-track)" }}>
        <span className="absolute inset-y-0 min-w-1.5 rounded-full" style={{ left: spec.lo === spec.hi ? undefined : lo, right: `calc(100% - ${hi})`, background: "var(--v-soft)" }} />
        <span className="absolute top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-[3px] border-surface shadow-[0_0_0_1px_rgb(20_55_90/0.18)] transition-[left] duration-500" style={{ left: `clamp(7px, ${pos(v)}, calc(100% - 7px))`, background: color }} />
      </span>
      <span className="mt-1 block text-caption text-muted tnum">Limits {spec.band}</span>
    </span>
  );
}

function Trend({ spec, line, color, tall }: { spec: VitalSpec; line: { at: string; v: number }[]; color: string; tall: boolean }) {
  const id = useId();
  const W = 200, H = tall ? 64 : 44;
  const lo = Math.min(spec.lo, ...line.map((p) => p.v)), hi = Math.max(spec.hi, ...line.map((p) => p.v));
  const x = (i: number) => 5 + (i / (line.length - 1)) * (W - 10);
  const y = (v: number) => at(v, lo, hi, H, 6);
  const d = line.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(p.v).toFixed(1)}`).join("");
  const t = (s: string) => new Date(s).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });
  return (
    <span className="mt-1.5 block">
      <svg viewBox={`0 0 ${W} ${H}`} className="block w-full" role="img" aria-label={`${line.length} readings: ${line.map((p) => p.v).join(", ")}`}>
        <defs><linearGradient id={id} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={color} stopOpacity={0.24} /><stop offset="1" stopColor={color} stopOpacity={0} /></linearGradient></defs>
        <rect x={0} width={W} y={y(spec.hi)} height={Math.max(2, y(spec.lo) - y(spec.hi))} rx={3} fill="var(--v-soft)" opacity={0.45} />
        <path d={`${d}L${x(line.length - 1)} ${H}L${x(0)} ${H}Z`} fill={`url(#${id})`} />
        <path d={d} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" pathLength={1} className="draw-line" vectorEffect="non-scaling-stroke" />
        {line.map((p, i) => <circle key={i} cx={x(i)} cy={y(p.v)} r={i === line.length - 1 ? 4 : 2.2} fill={color} stroke="var(--c-surface)" strokeWidth={1.4}><title>{`${t(p.at)}: ${p.v} ${spec.unit}`}</title></circle>)}
      </svg>
      <span className="mt-0.5 flex justify-between text-caption text-muted tnum"><span>{t(line[0].at)}</span><span>{line.length} readings</span><span>{t(line[line.length - 1].at)}</span></span>
    </span>
  );
}

/** A score on its scale: tall bars in the score's own bands with a marker where this patient is. */
export function ScoreBars({ score, max, bands }: { score: number; max: number; bands: { to: number; color: string }[] }) {
  return (
    <span aria-hidden className="flex h-12 items-end gap-[3px]">
      {Array.from({ length: max + 1 }, (_, i) => {
        const here = i === Math.min(max, score);
        return <span key={i} className="relative flex-1 rounded-[3px]" style={{ height: here ? "100%" : "62%", background: bands.find((b) => i <= b.to)!.color, opacity: here ? 1 : i < score ? 0.55 : 0.28 }} />;
      })}
    </span>
  );
}
