// HEAL design system primitives. Restyle here, not in every screen.
"use client";
import { createContext, useContext, useLayoutEffect, useRef, useState } from "react";
import type { Tier } from "@/lib/types";
import { GLOSSARY } from "./glossary";
import { Bump, CountText, Glide } from "./motion";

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
  secondary: "fx-soft bg-surface text-ink border border-line hover:bg-well hover:border-line-strong",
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
        // A finger needs 44px; a pointer does not, so the taller size is only on touch screens.
        size === "sm" ? "h-7 coarse:h-11 px-3 text-caption" : "h-9 coarse:h-11 px-4 text-body",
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
    <kbd className={cx("ml-1 hidden rounded border border-line bg-well px-1 font-mono text-caption leading-4 text-ink sm:inline", className)}>
      {children}
    </kbd>
  );
}

export function Card({
  title, subtitle, action, children, className = "", bodyClass = "p-4", id, info, help, lift = false, plate = false,
}: {
  title?: React.ReactNode; subtitle?: React.ReactNode; icon?: string; action?: React.ReactNode; info?: string; help?: string;
  children: React.ReactNode; className?: string; bodyClass?: string; id?: string; lift?: boolean;
  /** On the tint: only for the plate that says whose record this is. */ plate?: boolean;
}) {
  return (
    <section id={id} className={cx("animate-rise rounded-card shadow-card", plate ? "tint tint-fill" : "bg-surface", lift && "lift", className)}>
      {title && (
        <header className="flex items-center justify-between gap-3 px-4 pt-4 pb-1.5">
          {/* No coloured tile here. A filled icon chip on every heading is the look of a demo dashboard, and with
              one on each card the colour stops meaning anything; the words carry the section. Tiles are kept where
              they identify a thing the reader picks from a list, which is what they are for. */}
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="min-w-0">
              {/* Section headings wrap; they do not truncate. "Waiting for your sign-off" was being cut to
                  "Waiting for your sign…" at ordinary widths, and a heading is how a reader knows what they are
                  looking at — it is the last thing on a card that should be sacrificed for space. */}
              <h2 className="flex items-center gap-1.5 text-title font-semibold tracking-[-0.01em]">{title}{(info || help) && <Info term={info} text={help} below />}</h2>
              {subtitle && <p className="text-caption text-muted">{subtitle}</p>}
            </div>
          </div>
          {action}
        </header>
      )}
      <div className={bodyClass}>{children}</div>
    </section>
  );
}

/** The icon and colour of the page on screen, set once by the shell (app/page.tsx). Null on the overview. */
export const PageMark = createContext<{ icon: string; hue: string } | null>(null);

/** `subtitle` is for live facts. How a page works goes in `help`, behind the (i), so the page itself stays quiet. */
export function PageHeader({ eyebrow, title, subtitle, actions, info, help }: {
  eyebrow?: React.ReactNode; title: React.ReactNode; subtitle?: React.ReactNode; actions?: React.ReactNode; info?: string; help?: string;
}) {
  const mark = useContext(PageMark);
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div className="flex min-w-0 items-center gap-3.5">
        {mark && <HueTile icon={mark.icon} hue={mark.hue} size={52} active className="mark-in hidden sm:grid" />}
        <div className="min-w-0">
        {eyebrow && <p className="mb-1 text-caption font-semibold uppercase tracking-[0.06em] text-primary">{eyebrow}</p>}
        <h1 className="flex items-center gap-2 text-display font-bold tracking-[-0.03em]">{title}{(info || help) && <Info term={info} text={help} below className="mt-1" />}</h1>
        {subtitle && <p className="mt-1 max-w-2xl text-muted">{subtitle}</p>}
        </div>
      </div>
      {actions && <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

// The badge says what it means. T0 to T3 mean nothing to a pharmacist, and "T2" reads as triage 2 on a
// clinical screen, so the code is shown only where it is the subject: the admin agent pages (`code`).
const TIER: Record<Tier, { label: string; cls: string; icon: string }> = {
  T0: { label: "Read only", cls: "bg-well text-muted border-line-strong", icon: "visibility" },
  T1: { label: "Done for you", cls: "bg-t1-bg text-t1 border-t1-line", icon: "bolt" },
  T2: { label: "Needs a signature", cls: "bg-t2-bg text-t2 border-t2-line", icon: "front_hand" },
  T3: { label: "Human only", cls: "bg-t3 text-surface border-t3", icon: "lock" },
};

/** `code` adds the T0-T3 letter: admin agent pages only. `short` is kept so older call sites still build. */
export function TierBadge({ tier, code = false }: { tier: Tier; code?: boolean; short?: boolean }) {
  const t = TIER[tier];
  return (
    <span title={GLOSSARY[tier] ?? t.label} className={cx("inline-flex h-5 items-center gap-1 whitespace-nowrap rounded-full border px-1.5 text-caption font-semibold", t.cls)}>
      <Icon name={t.icon} size={12} />
      {code && <span className="font-mono">{tier}</span>}
      {t.label}
    </span>
  );
}

const TRIAGE_BG = ["", "bg-triage-1", "bg-triage-2", "bg-triage-3", "bg-triage-4", "bg-triage-5"];
export const TRIAGE_NAME = ["", "Resuscitation", "Emergent", "Urgent", "Less urgent", "Non-urgent"];

export function TriagePill({ level, withLabel = false }: { level: number | null; withLabel?: boolean }) {
  if (!level) return withLabel
    ? <span className="inline-flex h-5 items-center rounded-full border border-dashed border-line-strong px-2 text-caption text-muted">Untriaged</span>
    : <span title="Not triaged yet" className="grid h-5 w-5 place-items-center rounded-full border border-dashed border-line-strong text-caption text-faint">–</span>;
  return (
    <span title={`Triage ${level}: ${TRIAGE_NAME[level]}`} className="inline-flex items-center gap-1.5">
      {/* Black on every triage colour: 5.2:1 to 11.7:1 light, 5.8:1 to 14.9:1 dark. White failed AA on all
          five fills (1.8:1 to 4.0:1). The fills themselves are unchanged. */}
      <span className={cx("grid h-5 min-w-5 place-items-center rounded-full px-1 text-caption font-bold tnum text-black", TRIAGE_BG[level], level === 1 && "animate-pulse-ring")}>
        {level}
      </span>
      {withLabel && <span className="text-caption font-semibold text-ink-2">{TRIAGE_NAME[level]}</span>}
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
    <span className={cx("inline-flex h-5 items-center gap-1 whitespace-nowrap rounded-full px-2 text-caption font-medium", TONE[tone], className)}>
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

/**
 * An empty list is not a confirmed "no allergies": today nobody asking and the patient having none look the
 * same in the record. So an empty list is neutral and says so, never a green tick. Pass `status` once the
 * record can tell the two apart (PatientOut.allergy_status).
 */
export function AllergyChip({ allergies, status }: { allergies: string[]; status?: "recorded" | "none_confirmed" | "not_confirmed" | null }) {
  if (!allergies.length) {
    // null: the reader's role may not see clinical detail, so the list is empty for them, not for the
    // patient. That must never read as "no allergies".
    if (status === null) return <Pill tone="neutral" icon="lock">Allergies not shown for your role</Pill>;
    if (status === "none_confirmed") return <Pill tone="ok" icon="check">No known allergies, confirmed</Pill>;
    return <Pill tone="neutral" icon="help">Allergies not confirmed</Pill>;
  }
  return (
    <span className="inline-flex h-5 items-center gap-1 whitespace-nowrap rounded-full border border-critical-line bg-critical-bg px-2 text-caption font-semibold capitalize text-critical">
      <Icon name="warning" size={13} />
      {allergies.map((a) => (a.length <= 5 ? a.toUpperCase() : a)).join(", ")}
    </span>
  );
}

// The semantic tokens, not the iOS system colours: #ff9500 orange on paper measured 2.12:1, so an amber
// figure could not be read. These four clear 4.5:1 on canvas, surface and well in both themes.
const TONE_COLOR = { critical: "var(--color-critical)", warn: "var(--color-t2)", ok: "var(--color-ok)", info: "var(--color-t1)" } as const;

export type Weight = "hero" | "major" | "minor";

/** Weight cards: how big a number is drawn says how much it matters. One hero per row (the thing this role watches
 *  most), majors beside it, minors for context. A non-zero critical number pulses so it is never missed. */
export function Stat({ label, value, hint, icon, tone, ring, info, weight = "major", onClick }: {
  label: string; value: React.ReactNode; hint?: React.ReactNode; icon?: string; tone?: "warn" | "critical" | "ok" | "info"; ring?: number; info?: string;
  weight?: Weight; onClick?: () => void;
}) {
  const color = tone ? TONE_COLOR[tone] : "var(--color-primary)";
  const alarm = tone === "critical" && value !== 0 && value !== "0";
  const Tag = onClick ? "button" : "div";
  if (weight === "hero") {
    // No tinted gradient and no 120px ghost glyph behind the number: decoration that said nothing and made a
    // work screen look like a sales dashboard. The figure, its name and the ring are the whole card.
    return (
      <Tag onClick={onClick}
        className={cx("lift relative col-span-2 @xl/page:col-span-3 @4xl/page:col-span-2 flex items-center gap-5 overflow-hidden rounded-card tint tint-fill px-5 py-4 text-left shadow-card", onClick && "cursor-pointer")}>
        <div className="relative min-w-0 flex-1">
          <div className={cx("flex items-center gap-2 text-caption font-semibold uppercase tracking-[0.05em]", tone ? "" : "text-muted")} style={tone ? { color } : undefined}>
            {alarm && <span className="h-2 w-2 rounded-full animate-pulse-ring" style={{ background: color }} />}
            <span className="truncate">{label}</span>{info && <Info term={info} />}
          </div>
          <div className="mt-1 text-display-lg font-bold tracking-[-0.04em] tnum" style={tone ? { color } : undefined}><CountText value={value} /></div>
          {hint && <div className="mt-0.5 truncate text-body text-muted">{hint}</div>}
        </div>
        {ring != null && <Ring value={ring} color={color} size={76} stroke={7} icon={icon} />}
      </Tag>
    );
  }
  const minor = weight === "minor";
  return (
    <Tag onClick={onClick} className={cx("lift relative flex items-center gap-3 overflow-hidden rounded-card bg-surface text-left shadow-card", minor ? "px-3.5 py-3" : "px-4 py-3.5",
      alarm && "ring-1 ring-critical-line", onClick && "cursor-pointer")}>
      {alarm && <span aria-hidden className="absolute inset-y-0 left-0 w-1 bg-critical" />}
      <div className="min-w-0 flex-1">
        <div className={cx("flex items-center gap-2 font-medium text-muted", minor ? "text-caption" : "text-caption")}>
          {icon && ring == null && <IconTile icon={icon} color={color} size={minor ? 18 : 22} />}
          <span className="truncate">{label}</span>
          {info && <Info term={info} />}
        </div>
        <div className={cx("font-bold tracking-[-0.03em] tnum", minor ? "mt-1 text-heading leading-6 text-ink-2" : "mt-1.5 text-display leading-8")} style={tone && !minor ? { color } : undefined}>
          <CountText value={value} />
        </div>
        {hint && <div className="truncate text-caption text-muted">{hint}</div>}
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

export interface Figure {
  label: string; value: React.ReactNode; hint?: React.ReactNode; info?: string;
  /** Colour only when somebody has to act on this number. Leave it out otherwise. */
  tone?: "warn" | "critical" | "ok" | "info";
  /** Makes the figure a button, normally to filter the list below it. */
  onClick?: () => void;
  active?: boolean;
  /** A small tile beside the number, in the given colour. */
  icon?: string; hue?: string;
}

/**
 * One slim line of figures over a list: number, then what it counts. Hairlines between them, no cards, no
 * gradient, no glyph. This replaces the big card row that used to open almost every screen and pushed the
 * actual work below the fold. Leave it out entirely where the numbers tell nobody anything.
 */
export function Figures({ items, className = "mb-5" }: { items: (Figure | false | null | undefined)[]; className?: string }) {
  const list = items.filter(Boolean) as Figure[];
  if (!list.length) return null;
  return (
    <div className={cx("flex flex-wrap items-stretch gap-y-3 rounded-card tint tint-fill px-1 py-3.5 shadow-card", className)}>
      {list.map((f) => {
        const color = f.tone ? TONE_COLOR[f.tone] : undefined;
        const body = (
          <>
            <span className="flex items-center gap-1.5 text-caption font-medium text-muted">
              {f.icon && <HueTile icon={f.icon} hue={f.hue ?? "var(--h-teal)"} size={22} active={f.active} />}
              <span className="truncate">{f.label}</span>{f.info && <Info term={f.info} />}
            </span>
            <span className="mt-0.5 block text-heading leading-6 font-bold tracking-[-0.02em] tnum" style={color ? { color } : undefined}><Bump on={typeof f.value === "object" ? null : f.value} className="origin-left"><CountText value={f.value} /></Bump></span>
            {f.hint && <span className="block truncate text-caption text-muted">{f.hint}</span>}
          </>
        );
        return (
          <div key={f.label} className="min-w-0 flex-1 basis-[7.5rem] border-l border-line first:border-l-0">
            {f.onClick
              ? <button onClick={f.onClick} aria-pressed={f.active} className={cx("fx-toggle block h-full w-full rounded-[10px] px-3 py-1 text-left hover:bg-well", f.active && "bg-well")}>{body}</button>
              : <div className="px-3 py-1">{body}</div>}
          </div>
        );
      })}
    </div>
  );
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
          className="ring-draw" strokeDasharray={c} style={{ stroke: color, ["--ring" as string]: c, ["--off" as string]: c * (1 - v) }} />
      </svg>
      <span className="ring-mark absolute inset-0 grid place-items-center" style={{ color }}>
        {label ?? (icon && <Icon name={icon} size={size * 0.36} fill />)}
      </span>
    </span>
  );
}

/** iOS Settings-style rounded square with a white symbol. */
const TILE_COLORS: Record<string, string> = {
  home: "var(--c-gray-deep)", front_hand: "var(--c-orange-deep)", task_alt: "var(--c-green-deep)", checklist: "var(--c-indigo-deep)",
  monitor_heart: "var(--c-red-deep)", ecg_heart: "var(--c-red-deep)", emergency: "var(--c-red-deep)", groups: "var(--c-blue-deep)",
  dashboard: "var(--c-blue-deep)", assignment_ind: "var(--c-teal-deep)", radiology: "var(--c-purple-deep)", description: "var(--c-purple-deep)",
  medication: "var(--c-mint-deep)", menu_book: "var(--c-teal-deep)", bed: "var(--c-green-deep)", king_bed: "var(--c-green-deep)",
  sync_alt: "var(--c-indigo-deep)", logout: "var(--c-pink-deep)", shield_person: "var(--c-gray-deep)", receipt_long: "var(--c-gray-deep)",
  inbox: "var(--c-blue-deep)", hub: "var(--c-primary)", auto_awesome: "var(--c-purple-deep)", history: "var(--c-gray-deep)",
  notifications: "var(--c-red-deep)", smart_toy: "var(--c-indigo-deep)", bolt: "var(--c-blue-deep)", visibility: "var(--c-gray-deep)",
  folder_open: "var(--c-blue-deep)", person_add: "var(--c-teal-deep)", badge: "var(--c-teal-deep)", stethoscope: "var(--c-blue-deep)",
  chair: "var(--c-orange-deep)", schedule: "var(--c-indigo-deep)", hourglass_top: "var(--c-orange-deep)", check_circle: "var(--c-green-deep)",
  manage_accounts: "var(--c-gray-deep)", group: "var(--c-blue-deep)", science: "var(--c-purple-deep)", content_cut: "var(--c-pink-deep)",
};
/** A tile in a page's own colour (lib/roles.ts viewHue): tinted at rest, filled when it is the one you are on. */
export function HueTile({ icon, hue, size = 28, active = false, className = "" }: {
  icon: string; hue: string; size?: number; active?: boolean; className?: string;
}) {
  return (
    <span className={cx("hue-tile grid shrink-0 place-items-center", active && "is-on", className)}
      style={{ width: size, height: size, borderRadius: size * 0.28, ["--hue" as string]: hue }}>
      <Icon name={icon} size={size * 0.62} fill />
    </span>
  );
}

/** `neutral` drops the colour: for menus and lists, where a colour would say something it does not mean. */
export function IconTile({ icon, color, size = 28, className = "", neutral = false, active = false }: {
  icon: string; color?: string; size?: number; className?: string; neutral?: boolean; active?: boolean;
}) {
  if (neutral) {
    return (
      <span className={cx("grid shrink-0 place-items-center", active ? "bg-primary/15 text-primary" : "bg-well text-ink-2", className)}
        style={{ width: size, height: size, borderRadius: size * 0.28 }}>
        <Icon name={icon} size={size * 0.62} fill />
      </span>
    );
  }
  return (
    <span className={cx("grid shrink-0 place-items-center text-white", color && !color.includes("-deep") && "on-tone", className)}
      style={{ width: size, height: size, borderRadius: size * 0.28, background: color ?? TILE_COLORS[icon] ?? "var(--c-primary)" }}>
      <Icon name={icon} size={size * 0.62} fill />
    </span>
  );
}

/** Quiet, cool colours only, picked by name so a person keeps theirs. Never red, orange, yellow or bright green: those
 *  belong to triage and safety, and a face must not look like a warning. */
const FACES = [["#cfe6dc", "#0d4a3f"], ["#cfe0ee", "#1c4364"], ["#dcd8ef", "#403a78"], ["#d9e3c8", "#3b4a1c"], ["#ead6e4", "#6a2f58"], ["#cde5e8", "#134b54"]] as const;
export function Avatar({ name, size = 32, className = "" }: { name: string; size?: number; className?: string }) {
  const text = name.split(/\s+/).filter((w) => /^[A-Za-z]/.test(w) && !/^(Dr\.?|RN|PharmD)$/.test(w.replace(",", ""))).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
  const [bg, fg] = FACES[[...name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % FACES.length];
  return (
    <span className={cx("grid shrink-0 place-items-center rounded-full font-bold", className)}
      style={{ width: size, height: size, fontSize: size * 0.38, background: bg, color: fg }}>
      {text}
    </span>
  );
}

export function Tabs<T extends string>({ tabs, value, onChange, className = "" }: {
  tabs: { id: T; label: string; count?: number }[]; value: T; onChange: (v: T) => void; className?: string;
}) {
  return (
    // overflow-y-hidden and scrollbar-none: the row scrolls sideways without growing a stray vertical bar.
    <div role="tablist" data-glide className={cx("isolate flex gap-5 overflow-x-auto overflow-y-hidden scrollbar-none border-b border-line", className)}
      onKeyDown={(e) => {
        const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
        if (!step) return;
        e.preventDefault();
        const next = (tabs.findIndex((t) => t.id === value) + step + tabs.length) % tabs.length;
        onChange(tabs[next].id);
        e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
      }}>
      {tabs.map((t) => (
        <button
          key={t.id}
          role="tab"
          aria-selected={value === t.id}
          tabIndex={value === t.id ? 0 : -1}
          onClick={() => onChange(t.id)}
          className={cx(
            "fx-toggle relative -mb-px flex items-center gap-1.5 whitespace-nowrap border-b-2 border-transparent pb-2.5 text-body font-medium",
            value === t.id ? "text-ink" : "text-muted hover:text-ink",
          )}
        >
          {value === t.id && <Glide className="inset-x-0 -bottom-0.5 h-0.5 bg-primary" />}
          {t.label}
          {t.count != null && <span className={cx("rounded-full px-1.5 text-caption tnum", value === t.id ? "bg-primary-soft text-primary" : "bg-well text-muted")}>{t.count}</span>}
        </button>
      ))}
    </div>
  );
}

export function Segmented<T extends string>({ options, value, onChange }: {
  options: { id: T; label: string; count?: number }[]; value: T; onChange: (v: T) => void;
}) {
  return (
    <div data-glide className="isolate inline-flex max-w-full overflow-x-auto scrollbar-none rounded-[9px] bg-well p-0.5">
      {options.map((o) => (
        <button
          key={o.id}
          onClick={() => onChange(o.id)}
          aria-pressed={value === o.id}
          className={cx(
            "fx-toggle relative flex h-7 coarse:h-11 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[7px] px-3 text-caption font-semibold",
            value === o.id ? "text-ink" : "text-muted hover:text-ink",
          )}
        >
          {value === o.id && <Glide className="inset-0 rounded-[7px] bg-seg shadow-[0_1px_3px_rgb(0_0_0/0.12)]" />}
          {o.label}
          {/* The selected segment's background is --c-seg, which in dark mode was the same grey as faint:
              the count was invisible (1.00:1). Selected counts follow the label instead (5.50:1 dark). */}
          {o.count != null && <span className={cx("tnum", value === o.id ? "text-ink" : "text-muted")}>{o.count}</span>}
        </button>
      ))}
    </div>
  );
}

export function SearchInput({ value, onChange, placeholder, className = "" }: {
  value: string; onChange: (v: string) => void; placeholder: string; className?: string;
}) {
  return (
    // focus-ring: one solid primary outline round the whole field, not a 25% tint (which measured 1.35:1).
    <label className={cx("focus-ring flex h-9 coarse:h-11 items-center gap-2 rounded-[10px] bg-well px-2.5 text-muted", className)}>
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
    // role="alert": a screen reader hears the failure instead of it only appearing on screen.
    <p role="alert" className="flex items-start gap-2 rounded-xl border border-critical-line bg-critical-bg px-3 py-2 text-critical">
      <Icon name="error" size={17} className="mt-px" />
      {error}
    </p>
  );
}

export function Skeleton({ className = "" }: { className?: string }) {
  return <div aria-hidden className={cx("skeleton rounded-md", className)} />;
}

export function Field({ label, hint, children, className = "", info }: { label: string; hint?: string; children: React.ReactNode; className?: string; info?: string }) {
  return (
    <label className={cx("block", className)}>
      <span className="mb-1 flex items-baseline justify-between text-caption font-medium text-ink-2">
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
      className={cx("fx-toggle min-h-9 coarse:min-h-11 rounded-full border px-3.5 py-1.5 text-body font-medium transition-colors disabled:cursor-default",
        on ? onCls : "border-line bg-surface text-ink-2 hover:border-line-strong hover:text-ink disabled:hover:border-line")}>
      {children}
    </button>
  );
}

/** A labelled group of chips (not a <label>, so a click on the heading doesn't press the first chip). */
export function ChipField({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div role="group" aria-label={label}>
      <p className="mb-1 text-caption font-medium text-ink-2">{label}</p>
      <div className="flex flex-wrap gap-1.5">{children}</div>
      {hint && <p className="mt-1 text-caption text-faint">{hint}</p>}
    </div>
  );
}

/** A set of choices as an inset grouped list, the way a phone asks you to pick from a handful of things: one row
 *  each, a tick on what is chosen. A wrapped grid of pills gives every option the weight of a button, so a form
 *  of them competes with the one real action on the screen; rows read top to bottom and settle down. */
export function ChoiceList({ label, hint, options, selected, onPick, multiple = false, tone, collapse = false }: {
  label: string; hint?: string; options: string[]; selected: string[]; onPick: (value: string) => void;
  multiple?: boolean; tone?: "warn"; collapse?: boolean;
}) {
  const [open, setOpen] = useState(!collapse);
  // Closed, the row says what is chosen, as a phone's settings do. A choice with a sensible default does not need
  // to spend ten rows of the screen proving the other nine exist.
  if (collapse && !open) {
    const value = !selected.length ? "None"
      : selected.length === 1 ? selected[0] : `${selected.length} chosen`;
    return (
      <div>
        <button type="button" onClick={() => setOpen(true)} aria-expanded={false}
          className="flex min-h-11 w-full items-center gap-3 rounded-[12px] bg-surface px-3.5 text-left transition-colors hover:bg-well">
          <span className="shrink-0 text-title">{label}</span>
          <span className="min-w-0 flex-1 truncate text-right text-title text-muted">{value}</span>
          <Icon name="chevron_right" size={18} className="shrink-0 text-faint" />
        </button>
        {hint && <p className="mt-1.5 px-0.5 text-caption text-faint">{hint}</p>}
      </div>
    );
  }
  return (
    <div role="group" aria-label={label}>
      <p className="mb-1.5 flex items-center px-0.5 text-body font-medium text-muted">
        <span className="flex-1">{label}</span>
        {collapse && <button type="button" onClick={() => setOpen(false)} className="font-semibold text-primary">Done</button>}
      </p>
      <ul className="overflow-hidden rounded-[12px] bg-surface">
        {options.map((o, i) => {
          const on = selected.includes(o);
          return (
            <li key={o}>
              <button type="button" role={multiple ? "checkbox" : "radio"} aria-checked={on}
                onClick={() => { onPick(o); if (collapse && !multiple) setOpen(false); }}
                className="flex w-full items-center px-3.5 text-left transition-colors hover:bg-well">
                <span className={cx("flex min-h-11 min-w-0 flex-1 items-center gap-3 py-2", i > 0 && "border-t border-line")}>
                  <span className={cx("min-w-0 flex-1 text-title", on && "font-medium")}>{o}</span>
                  {on && <Icon name="check" size={19} className={cx("shrink-0", tone === "warn" ? "text-t2" : "text-primary")} />}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {hint && <p className="mt-1.5 px-0.5 text-caption text-faint">{hint}</p>}
    </div>
  );
}

// No outline-none: the field keeps the app's one focus ring (2px solid primary) from globals.css.
export const inputCls =
  "h-10 w-full rounded-[10px] border border-line bg-surface px-3 text-body text-ink transition-colors placeholder:text-faint focus:border-primary";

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
export function Info({ term, text, children, label, className = "", align = "center", below = false }: {
  term?: string; text?: string; children?: React.ReactNode; label?: string; className?: string; align?: "center" | "end"; below?: boolean;
}) {
  const [open, setOpen] = useState(false);
  // A tap fires hover and focus before its click, so the click asks whether it was open before the finger landed.
  const wasOpen = useRef(false);
  // The bubble is centred on a small button, so near an edge it is moved back inside the sheet or the screen.
  const tip = useRef<HTMLSpanElement>(null);
  const [shift, setShift] = useState(0);
  useLayoutEffect(() => {
    const el = tip.current;
    if (!open || !el) { setShift(0); return; }
    const r = el.getBoundingClientRect(), box = el.closest("[role=dialog]")?.getBoundingClientRect();
    const lo = Math.max(0, box?.left ?? 0) + 8, hi = Math.min(document.documentElement.clientWidth, box?.right ?? Infinity) - 8;
    setShift(r.left < lo ? lo - r.left : r.right > hi ? hi - r.right : 0);
  }, [open]);
  const body = children ?? text ?? (term ? GLOSSARY[term] : undefined);
  if (!body) return null;
  return (
    <span className={cx("group/info relative inline-flex align-middle", className)}
      onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)}>
      <button type="button" aria-label={label ?? `What is ${term ?? "this"}?`} aria-expanded={open}
        onPointerDown={() => { wasOpen.current = open; }}
        onClick={(e) => { e.preventDefault(); e.stopPropagation(); setOpen(e.detail === 0 ? !open : !wasOpen.current); }}
        onFocus={() => setOpen(true)} onBlur={() => setOpen(false)}
        className="tap grid h-5 w-5 place-items-center rounded-full text-muted transition-colors hover:bg-well hover:text-primary focus-visible:text-primary">
        <Icon name="info" size={15} />
      </button>
      {open && (
        <span role="tooltip" ref={tip} style={{ marginLeft: shift, marginRight: -shift }} className={cx("absolute z-[60] w-64 rounded-xl glass-dark px-3 py-2 text-left text-caption font-normal normal-case tracking-normal text-white animate-rise",
          below ? "top-full mt-1.5" : "bottom-full mb-1.5",
          align === "end" ? "right-0" : "left-1/2 -translate-x-1/2")}>
          {term && <span className="mb-0.5 block font-semibold">{term}</span>}
          {body}
        </span>
      )}
    </span>
  );
}
