// HEAL design system primitives. Restyle here, not in every screen.
"use client";
import { useState } from "react";
import type { Tier } from "@/lib/types";
import { GLOSSARY } from "./glossary";
import { CountText } from "./motion";

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");
export { cx };

export function Icon({ name, className = "", fill = false, size = 18 }: { name: string; className?: string; fill?: boolean; size?: number }) {
  return (
    <span aria-hidden className={cx("icon shrink-0", fill && "icon-fill", className)} style={{ fontSize: size }}>
      {name}
    </span>
  );
}

type BtnVariant = "primary" | "secondary" | "ghost" | "danger" | "approve-soft";
// Each variant is a purpose, and each purpose has one motion (see "motion" in globals.css).
const BTN: Record<BtnVariant, string> = {
  primary: "fx-primary bg-primary text-on-primary hover:bg-primary-hover shadow-card",
  secondary: "fx-soft bg-surface text-ink border border-line hover:bg-canvas hover:border-line-strong",
  ghost: "fx-soft text-muted hover:text-ink hover:bg-well",
  danger: "fx-danger text-critical",
  "approve-soft": "fx-primary bg-primary-soft text-primary hover:bg-primary-line/50",
};

export function Button({
  variant = "secondary", size = "md", icon, kbd, className = "", children, ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: BtnVariant; size?: "sm" | "md"; icon?: string; kbd?: string }) {
  return (
    <button
      {...rest}
      className={cx(
        "inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-full font-semibold disabled:opacity-40",
        size === "sm" ? "h-7 px-3 text-[12px]" : "h-9 px-4 text-body",
        BTN[variant], className,
      )}
    >
      {icon && <Icon name={icon} size={size === "sm" ? 15 : 17} />}
      {children}
      {kbd && <Kbd className={variant === "primary" ? "border-on-primary/25 bg-on-primary/10 text-on-primary/80" : ""}>{kbd}</Kbd>}
    </button>
  );
}

export function Kbd({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return (
    <kbd className={cx("ml-1 hidden rounded border border-line bg-well px-1 font-mono text-[10px] leading-4 text-muted sm:inline", className)}>
      {children}
    </kbd>
  );
}

export function Card({
  title, subtitle, icon, action, children, className = "", bodyClass = "p-4", id, info, lift = false,
}: {
  title?: React.ReactNode; subtitle?: React.ReactNode; icon?: string; action?: React.ReactNode; info?: string;
  children: React.ReactNode; className?: string; bodyClass?: string; id?: string; lift?: boolean;
}) {
  return (
    <section id={id} className={cx("animate-rise rounded-card bg-surface shadow-card", lift && "lift", className)}>
      {title && (
        <header className="flex items-center justify-between gap-3 px-4 pt-4 pb-1.5">
          <div className="flex min-w-0 items-center gap-2.5">
            {icon && <IconTile icon={icon} size={26} />}
            <div className="min-w-0">
              <h2 className="flex items-center gap-1.5 truncate text-title font-semibold tracking-[-0.01em]">{title}{info && <Info term={info} />}</h2>
              {subtitle && <p className="truncate text-[12px] text-muted">{subtitle}</p>}
            </div>
          </div>
          {action}
        </header>
      )}
      <div className={bodyClass}>{children}</div>
    </section>
  );
}

export function PageHeader({ eyebrow, title, subtitle, actions, info }: {
  eyebrow?: React.ReactNode; title: React.ReactNode; subtitle?: React.ReactNode; actions?: React.ReactNode; info?: string;
}) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        {eyebrow && <p className="mb-1 text-[12px] font-semibold uppercase tracking-[0.06em] text-primary">{eyebrow}</p>}
        <h1 className="flex items-center gap-2 text-display font-bold tracking-[-0.03em]">{title}{info && <Info term={info} className="mt-1" />}</h1>
        {subtitle && <p className="mt-1 max-w-2xl text-muted">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

const TIER: Record<Tier, { label: string; cls: string; icon: string }> = {
  T0: { label: "Read", cls: "bg-well text-muted border-line-strong", icon: "visibility" },
  T1: { label: "Auto", cls: "bg-t1-bg text-t1 border-t1-line", icon: "bolt" },
  T2: { label: "Needs approval", cls: "bg-t2-bg text-t2 border-t2-line", icon: "front_hand" },
  T3: { label: "Human only", cls: "bg-t3 text-surface border-t3", icon: "lock" },
};

export function TierBadge({ tier, short = false }: { tier: Tier; short?: boolean }) {
  const t = TIER[tier];
  return (
    <span title={`${tier}: ${GLOSSARY[tier] ?? t.label}`} className={cx("inline-flex h-5 items-center gap-1 whitespace-nowrap rounded-full border px-1.5 text-[10.5px] font-semibold", t.cls)}>
      <Icon name={t.icon} size={12} />
      {tier}{!short && <span className="font-medium"> {t.label}</span>}
    </span>
  );
}

const TRIAGE_BG = ["", "bg-triage-1", "bg-triage-2", "bg-triage-3", "bg-triage-4", "bg-triage-5"];
const TRIAGE_TEXT = ["", "text-triage-1", "text-triage-2", "text-triage-3", "text-triage-4", "text-triage-5"];
export const TRIAGE_NAME = ["", "Resuscitation", "Emergent", "Urgent", "Less urgent", "Non-urgent"];
export const triageText = (l: number) => TRIAGE_TEXT[l] ?? "";

export function TriagePill({ level, withLabel = false }: { level: number | null; withLabel?: boolean }) {
  if (!level) return withLabel
    ? <span className="inline-flex h-5 items-center rounded-full border border-dashed border-line-strong px-2 text-[11px] text-muted">Untriaged</span>
    : <span title="Not triaged yet" className="grid h-5 w-5 place-items-center rounded-full border border-dashed border-line-strong text-[11px] text-faint">–</span>;
  return (
    <span title={`Triage ${level}: ${TRIAGE_NAME[level]}`} className="inline-flex items-center gap-1.5">
      <span className={cx("grid h-5 min-w-5 place-items-center rounded-full px-1 text-[11px] font-bold tnum", level === 3 ? "text-black/80" : "text-white", TRIAGE_BG[level], level === 1 && "animate-pulse-ring")}>
        {level}
      </span>
      {withLabel && <span className={cx("text-[12px] font-medium", TRIAGE_TEXT[level])}>{TRIAGE_NAME[level]}</span>}
    </span>
  );
}

type Tone = "neutral" | "primary" | "ok" | "warn" | "critical" | "info" | "dark";
const TONE: Record<Tone, string> = {
  neutral: "bg-well text-ink-2",
  primary: "bg-primary-soft text-primary",
  ok: "bg-ok-bg text-ok",
  warn: "bg-t2-bg text-t2",
  critical: "bg-critical-bg text-critical",
  info: "bg-t1-bg text-t1",
  dark: "bg-t3 text-surface",
};

export function Pill({ tone = "neutral", icon, children, className = "" }: { tone?: Tone; icon?: string; children: React.ReactNode; className?: string }) {
  return (
    <span className={cx("inline-flex h-5 items-center gap-1 whitespace-nowrap rounded-full px-2 text-[11px] font-medium", TONE[tone], className)}>
      {icon && <Icon name={icon} size={13} />}
      {children}
    </span>
  );
}

const STATUS: Record<string, Tone> = {
  free: "ok", done: "ok", approved: "ok", admitted: "primary", in_progress: "primary", in_treatment: "primary",
  occupied: "neutral", cleaning: "info", waiting: "warn", pending: "warn", blocked: "neutral", rejected: "critical",
};
export function StatusPill({ status }: { status: string }) {
  return <Pill tone={STATUS[status] ?? "neutral"}>{status.replace(/_/g, " ")}</Pill>;
}

export function AllergyChip({ allergies }: { allergies: string[] }) {
  if (!allergies.length) return <Pill tone="ok" icon="check">NKDA</Pill>;
  return (
    <span className="inline-flex h-5 items-center gap-1 whitespace-nowrap rounded-full border border-critical-line bg-critical-bg px-2 text-[11px] font-semibold capitalize text-critical">
      <Icon name="warning" size={13} />
      {allergies.map((a) => (a.length <= 5 ? a.toUpperCase() : a)).join(", ")}
    </span>
  );
}

const TONE_COLOR = { critical: "var(--c-red)", warn: "var(--c-orange)", ok: "var(--c-green)", info: "var(--c-blue)" } as const;

export type Weight = "hero" | "major" | "minor";

/** Weight cards: how big a number is drawn says how much it matters. One hero per row (the thing this role watches
 *  most), majors beside it, minors for context. A non-zero critical number pulses so it is never missed. */
export function Stat({ label, value, hint, icon, tone, ring, info, weight = "major", onClick }: {
  label: string; value: React.ReactNode; hint?: React.ReactNode; icon?: string; tone?: "warn" | "critical" | "ok" | "info"; ring?: number; info?: string;
  weight?: Weight; onClick?: () => void;
}) {
  const color = tone ? TONE_COLOR[tone] : "var(--c-primary)";
  const alarm = tone === "critical" && value !== 0 && value !== "0";
  const Tag = onClick ? "button" : "div";
  if (weight === "hero") {
    return (
      <Tag onClick={onClick} style={{ ["--tint" as string]: color }}
        className={cx("lift relative col-span-2 @xl/page:col-span-3 @4xl/page:col-span-2 flex items-center gap-5 overflow-hidden rounded-card px-5 py-4 text-left shadow-card", onClick && "cursor-pointer")}>
        <span aria-hidden className="absolute inset-0 bg-surface" />
        <span aria-hidden className="absolute inset-0" style={{ background: `linear-gradient(120deg, color-mix(in srgb, ${color} 13%, transparent), transparent 65%)` }} />
        {icon && <span aria-hidden className="absolute -right-3 -bottom-6 opacity-[0.07]" style={{ color }}><Icon name={icon} size={120} fill /></span>}
        <div className="relative min-w-0 flex-1">
          <div className="flex items-center gap-2 text-[12px] font-semibold uppercase tracking-[0.05em]" style={{ color }}>
            {alarm && <span className="h-2 w-2 rounded-full animate-pulse-ring" style={{ background: color }} />}
            <span className="truncate">{label}</span>{info && <Info term={info} />}
          </div>
          <div className="mt-1 text-[44px] leading-[48px] font-bold tracking-[-0.04em] tnum" style={tone ? { color } : undefined}><CountText value={value} /></div>
          {hint && <div className="mt-0.5 truncate text-[12.5px] text-muted">{hint}</div>}
        </div>
        {ring != null ? <Ring value={ring} color={color} size={76} stroke={7} icon={icon} />
          : icon && <span className="relative"><IconTile icon={icon} color={color} size={48} /></span>}
      </Tag>
    );
  }
  const minor = weight === "minor";
  return (
    <Tag onClick={onClick} className={cx("lift relative flex items-center gap-3 overflow-hidden rounded-card bg-surface text-left shadow-card", minor ? "px-3.5 py-3" : "px-4 py-3.5",
      alarm && "ring-1 ring-critical-line", onClick && "cursor-pointer")}>
      {alarm && <span aria-hidden className="absolute inset-y-0 left-0 w-1 bg-critical" />}
      <div className="min-w-0 flex-1">
        <div className={cx("flex items-center gap-2 font-medium text-muted", minor ? "text-[11.5px]" : "text-[12px]")}>
          {icon && ring == null && <IconTile icon={icon} color={color} size={minor ? 18 : 22} />}
          <span className="truncate">{label}</span>
          {info && <Info term={info} />}
        </div>
        <div className={cx("font-bold tracking-[-0.03em] tnum", minor ? "mt-1 text-[20px] leading-6 text-ink-2" : "mt-1.5 text-[26px] leading-8")} style={tone && !minor ? { color } : undefined}>
          <CountText value={value} />
        </div>
        {hint && <div className="truncate text-[12px] text-muted">{hint}</div>}
      </div>
      {ring != null && <Ring value={ring} color={color} size={minor ? 40 : 52} icon={icon} />}
    </Tag>
  );
}

/** Row of weight cards. Five tracks on a wide page: the hero takes two (40%, close to the golden 38.2%), the rest one
 *  each. On a mid-width page the hero gets its own row over three equal cards; on a phone, two columns. */
export function StatGrid({ children, className = "mb-6" }: { children: React.ReactNode; className?: string }) {
  return <div className={cx("stagger grid grid-cols-2 gap-3 @xl/page:grid-cols-3 @4xl/page:grid-cols-5", className)}>{children}</div>;
}

/** Labelled facts in a tidy grid instead of a sentence joined with dots. */
export function Facts({ items, cols = 3, className = "" }: {
  items: ([string, React.ReactNode] | false | null | undefined)[]; cols?: 2 | 3 | 4; className?: string;
}) {
  const list = items.filter(Boolean) as [string, React.ReactNode][];
  return (
    <dl className={cx("grid gap-x-5 gap-y-2.5", cols === 2 ? "grid-cols-2" : cols === 3 ? "grid-cols-2 sm:grid-cols-3" : "grid-cols-2 sm:grid-cols-4", className)}>
      {list.map(([k, v]) => (
        <div key={k} className="min-w-0">
          <dt className="text-label font-semibold uppercase text-faint">{k}</dt>
          <dd className="mt-0.5 truncate text-ink">{v ?? "–"}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Progress ring (0..1) with an optional symbol in the middle. */
export function Ring({ value, color = "var(--c-primary)", size = 44, stroke = 5, icon, label }: {
  value: number; color?: string; size?: number; stroke?: number; icon?: string; label?: React.ReactNode;
}) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const v = Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0));
  return (
    <span className="relative grid shrink-0 place-items-center" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={stroke} style={{ stroke: `color-mix(in srgb, ${color} 18%, transparent)` }} />
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={stroke} strokeLinecap="round"
          strokeDasharray={c} strokeDashoffset={c * (1 - v)} style={{ stroke: color, transition: "stroke-dashoffset .6s cubic-bezier(.2,.8,.2,1)" }} />
      </svg>
      <span className="absolute inset-0 grid place-items-center" style={{ color }}>
        {label ?? (icon && <Icon name={icon} size={size * 0.36} fill />)}
      </span>
    </span>
  );
}

/** iOS Settings-style rounded square with a white symbol. */
const TILE_COLORS: Record<string, string> = {
  home: "var(--c-gray)", front_hand: "var(--c-orange)", task_alt: "var(--c-green)", checklist: "var(--c-indigo)",
  monitor_heart: "var(--c-red)", ecg_heart: "var(--c-red)", emergency: "var(--c-red)", groups: "var(--c-blue)",
  dashboard: "var(--c-blue)", assignment_ind: "var(--c-teal)", radiology: "var(--c-purple)", description: "var(--c-purple)",
  medication: "var(--c-mint)", menu_book: "var(--c-teal)", bed: "var(--c-green)", king_bed: "var(--c-green)",
  sync_alt: "var(--c-indigo)", logout: "var(--c-pink)", shield_person: "var(--c-gray)", receipt_long: "var(--c-gray)",
  inbox: "var(--c-blue)", hub: "var(--c-primary)", auto_awesome: "var(--c-purple)", history: "var(--c-gray)",
  notifications: "var(--c-red)", smart_toy: "var(--c-indigo)", bolt: "var(--c-blue)", visibility: "var(--c-gray)",
  folder_open: "var(--c-blue)", person_add: "var(--c-teal)", badge: "var(--c-teal)", stethoscope: "var(--c-blue)",
  chair: "var(--c-orange)", schedule: "var(--c-indigo)", hourglass_top: "var(--c-orange)", check_circle: "var(--c-green)",
  manage_accounts: "var(--c-gray)", group: "var(--c-blue)", science: "var(--c-purple)", content_cut: "var(--c-pink)",
};
export function IconTile({ icon, color, size = 28, className = "" }: { icon: string; color?: string; size?: number; className?: string }) {
  return (
    <span className={cx("grid shrink-0 place-items-center text-white", className)}
      style={{ width: size, height: size, borderRadius: size * 0.28, background: color ?? TILE_COLORS[icon] ?? "var(--c-primary)" }}>
      <Icon name={icon} size={size * 0.62} fill />
    </span>
  );
}

const AVATAR_TONES = ["var(--c-teal)", "var(--c-blue)", "var(--c-indigo)", "var(--c-orange)", "var(--c-pink)", "var(--c-green)"];
export function Avatar({ name, size = 32, className = "" }: { name: string; size?: number; className?: string }) {
  const text = name.split(/\s+/).filter((w) => /^[A-Za-z]/.test(w) && !/^(Dr\.?|RN|PharmD)$/.test(w.replace(",", ""))).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
  const tone = AVATAR_TONES[[...name].reduce((a, c) => a + c.charCodeAt(0), 0) % AVATAR_TONES.length];
  return (
    <span className={cx("grid shrink-0 place-items-center rounded-full font-semibold text-white", className)}
      style={{ width: size, height: size, fontSize: size * 0.38, background: `linear-gradient(160deg, color-mix(in srgb, ${tone} 75%, white), ${tone})` }}>
      {text}
    </span>
  );
}

export function Tabs<T extends string>({ tabs, value, onChange, className = "" }: {
  tabs: { id: T; label: string; count?: number }[]; value: T; onChange: (v: T) => void; className?: string;
}) {
  return (
    <div role="tablist" className={cx("flex gap-5 overflow-x-auto border-b border-line", className)}>
      {tabs.map((t) => (
        <button
          key={t.id}
          role="tab"
          aria-selected={value === t.id}
          onClick={() => onChange(t.id)}
          className={cx(
            "fx-toggle -mb-px flex items-center gap-1.5 whitespace-nowrap border-b-2 pb-2.5 text-body font-medium",
            value === t.id ? "border-primary text-ink" : "border-transparent text-muted hover:text-ink",
          )}
        >
          {t.label}
          {t.count != null && <span className={cx("rounded-full px-1.5 text-[11px] tnum", value === t.id ? "bg-primary-soft text-primary" : "bg-well text-muted")}>{t.count}</span>}
        </button>
      ))}
    </div>
  );
}

export function Segmented<T extends string>({ options, value, onChange }: {
  options: { id: T; label: string; count?: number }[]; value: T; onChange: (v: T) => void;
}) {
  return (
    <div className="inline-flex rounded-[9px] bg-well p-0.5">
      {options.map((o) => (
        <button
          key={o.id}
          onClick={() => onChange(o.id)}
          aria-pressed={value === o.id}
          className={cx(
            "fx-toggle flex h-7 items-center gap-1.5 rounded-[7px] px-3 text-[12px] font-semibold",
            value === o.id ? "bg-seg text-ink shadow-[0_1px_3px_rgb(0_0_0/0.12)]" : "text-muted hover:text-ink",
          )}
        >
          {o.label}
          {o.count != null && <span className="text-faint tnum">{o.count}</span>}
        </button>
      ))}
    </div>
  );
}

export function SearchInput({ value, onChange, placeholder, className = "" }: {
  value: string; onChange: (v: string) => void; placeholder: string; className?: string;
}) {
  return (
    <label className={cx("flex h-9 items-center gap-2 rounded-[10px] bg-well px-2.5 text-muted focus-within:ring-2 focus-within:ring-primary/25", className)}>
      <Icon name="search" size={17} />
      <input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} className="min-w-0 flex-1 bg-transparent text-body text-ink outline-none placeholder:text-faint" />
    </label>
  );
}

export function Empty({ icon = "check_circle", title, children, action }: {
  icon?: string; title: string; children?: React.ReactNode; action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center px-6 py-12 text-center animate-rise">
      <span className="buddy-bob"><IconTile icon={icon} size={48} color="var(--c-primary)" /></span>
      <h3 className="mt-3 text-title font-semibold">{title}</h3>
      {children && <p className="mt-1 max-w-sm text-muted">{children}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function ErrorNote({ error }: { error: string }) {
  return (
    <p className="flex items-start gap-2 rounded-xl border border-critical-line bg-critical-bg px-3 py-2 text-critical">
      <Icon name="error" size={17} className="mt-px" />
      {error}
    </p>
  );
}

export function Skeleton({ className = "" }: { className?: string }) {
  return <div className={cx("animate-shimmer rounded-md bg-well", className)} />;
}

export function Field({ label, hint, children, className = "", info }: { label: string; hint?: string; children: React.ReactNode; className?: string; info?: string }) {
  return (
    <label className={cx("block", className)}>
      <span className="mb-1 flex items-baseline justify-between text-[12px] font-medium text-ink-2">
        <span className="flex items-center gap-1">{label}{info && <Info term={info} />}</span>
        {hint && <span className="font-normal text-faint">{hint}</span>}
      </span>
      {children}
    </label>
  );
}

/** A pick-one or tick-any chip, the same look as the step forms. Tone colours the chosen state for urgent choices. */
export function Chip({ on, onClick, disabled, tone, children }: { on: boolean; onClick: () => void; disabled?: boolean; tone?: "warn" | "critical"; children: React.ReactNode }) {
  const onCls = tone === "critical" ? "border-critical bg-critical-bg text-critical" : tone === "warn" ? "border-t2-line bg-t2-bg text-t2" : "border-primary bg-primary/12 text-ink";
  return (
    <button type="button" aria-pressed={on} disabled={disabled} onClick={onClick}
      className={cx("fx-toggle min-h-9 rounded-full border px-3.5 py-1.5 text-[13px] font-medium transition-colors disabled:cursor-default",
        on ? onCls : "border-line bg-surface text-ink-2 hover:border-line-strong hover:text-ink disabled:hover:border-line")}>
      {children}
    </button>
  );
}

/** A labelled group of chips (not a <label>, so a click on the heading doesn't press the first chip). */
export function ChipField({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div role="group" aria-label={label}>
      <p className="mb-1 text-[12px] font-medium text-ink-2">{label}</p>
      <div className="flex flex-wrap gap-1.5">{children}</div>
      {hint && <p className="mt-1 text-[11.5px] text-faint">{hint}</p>}
    </div>
  );
}

export const inputCls =
  "h-10 w-full rounded-[10px] border border-line bg-surface px-3 text-body text-ink outline-none transition-colors placeholder:text-faint focus:border-primary focus:ring-2 focus:ring-primary/10";

export function Dot({ className = "bg-ok" }: { className?: string }) {
  return <span className={cx("inline-block h-1.5 w-1.5 shrink-0 rounded-full", className)} />;
}

export function KeyValue({ label, children, info }: { label: string; children: React.ReactNode; info?: string }) {
  return (
    <div className="min-w-0">
      <dt className="flex items-center gap-1 text-label font-semibold uppercase text-faint">{label}{info && <Info term={info} />}</dt>
      <dd className="mt-0.5 line-clamp-2 text-ink">{children}</dd>
    </div>
  );
}

/** Shared table styling: hairline rows, roomy cells, no vertical borders. */
export const tableCls =
  "w-full [&_th]:whitespace-nowrap [&_th]:px-3 [&_th]:py-2.5 [&_th]:text-left [&_th]:text-label [&_th]:font-semibold [&_th]:uppercase [&_th]:text-faint " +
  "[&_td]:px-3 [&_td]:py-2.5 [&_th:first-child]:pl-4 [&_td:first-child]:pl-4 [&_th:last-child]:pr-4 [&_td:last-child]:pr-4 [&_tbody_tr]:border-t [&_tbody_tr]:border-line";

/** (i) button that explains a term on hover, focus or tap. Pass a GLOSSARY key, or your own text. */
export function Info({ term, text, children, label, className = "", align = "center" }: {
  term?: string; text?: string; children?: React.ReactNode; label?: string; className?: string; align?: "center" | "end";
}) {
  const [open, setOpen] = useState(false);
  const body = children ?? text ?? (term ? GLOSSARY[term] : undefined);
  if (!body) return null;
  return (
    <span className={cx("group/info relative inline-flex align-middle", className)}
      onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)}>
      <button type="button" aria-label={label ?? `What is ${term ?? "this"}?`} aria-expanded={open}
        onClick={(e) => { e.preventDefault(); e.stopPropagation(); setOpen(!open); }}
        onFocus={() => setOpen(true)} onBlur={() => setOpen(false)}
        className="grid h-5 w-5 place-items-center rounded-full text-faint transition-colors hover:bg-well hover:text-primary focus-visible:text-primary">
        <Icon name="info" size={15} />
      </button>
      {open && (
        <span role="tooltip" className={cx("absolute bottom-full z-[60] mb-1.5 w-64 rounded-xl glass-dark px-3 py-2 text-left text-[12px] leading-[17px] font-normal normal-case tracking-normal text-white animate-rise",
          align === "end" ? "right-0" : "left-1/2 -translate-x-1/2")}>
          {term && <span className="mb-0.5 block font-semibold">{term}</span>}
          {body}
        </span>
      )}
    </span>
  );
}
