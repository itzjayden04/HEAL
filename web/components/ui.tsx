// HEAL design system primitives. Restyle here, not in every screen.
import type { Tier } from "@/lib/types";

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
const BTN: Record<BtnVariant, string> = {
  primary: "bg-primary text-white hover:bg-primary-hover shadow-card",
  secondary: "bg-surface text-ink border border-line hover:bg-canvas hover:border-line-strong",
  ghost: "text-muted hover:text-ink hover:bg-well",
  danger: "text-critical hover:bg-critical-bg",
  "approve-soft": "bg-primary-soft text-primary hover:bg-[#ccfbf1]",
};

export function Button({
  variant = "secondary", size = "md", icon, kbd, className = "", children, ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: BtnVariant; size?: "sm" | "md"; icon?: string; kbd?: string }) {
  return (
    <button
      {...rest}
      className={cx(
        "inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-lg font-medium transition-colors disabled:opacity-40",
        size === "sm" ? "h-7 px-2.5 text-[12px]" : "h-8 px-3 text-body",
        BTN[variant], className,
      )}
    >
      {icon && <Icon name={icon} size={size === "sm" ? 15 : 17} />}
      {children}
      {kbd && <Kbd className={variant === "primary" ? "border-white/25 bg-white/10 text-white/80" : ""}>{kbd}</Kbd>}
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
  title, subtitle, icon, action, children, className = "", bodyClass = "p-4", id,
}: {
  title?: React.ReactNode; subtitle?: React.ReactNode; icon?: string; action?: React.ReactNode;
  children: React.ReactNode; className?: string; bodyClass?: string; id?: string;
}) {
  return (
    <section id={id} className={cx("animate-rise rounded-xl border border-line bg-surface shadow-card", className)}>
      {title && (
        <header className="flex items-center justify-between gap-3 px-4 pt-3.5 pb-1">
          <div className="flex min-w-0 items-center gap-2">
            {icon && <Icon name={icon} className="text-faint" />}
            <div className="min-w-0">
              <h2 className="truncate text-title font-semibold tracking-[-0.01em]">{title}</h2>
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

export function PageHeader({ eyebrow, title, subtitle, actions }: {
  eyebrow?: React.ReactNode; title: React.ReactNode; subtitle?: React.ReactNode; actions?: React.ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        {eyebrow && <p className="mb-1 text-label font-semibold uppercase text-faint">{eyebrow}</p>}
        <h1 className="text-display font-semibold tracking-[-0.02em]">{title}</h1>
        {subtitle && <p className="mt-1 max-w-2xl text-muted">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

const TIER: Record<Tier, { label: string; cls: string; icon: string }> = {
  T0: { label: "Read", cls: "bg-well text-[#475569] border-line-strong", icon: "visibility" },
  T1: { label: "Auto", cls: "bg-t1-bg text-t1 border-t1-line", icon: "bolt" },
  T2: { label: "Needs approval", cls: "bg-t2-bg text-t2 border-t2-line", icon: "front_hand" },
  T3: { label: "Human only", cls: "bg-t3 text-white border-t3", icon: "lock" },
};

export function TierBadge({ tier, short = false }: { tier: Tier; short?: boolean }) {
  const t = TIER[tier];
  return (
    <span title={`${tier}: ${t.label}`} className={cx("inline-flex h-5 items-center gap-1 whitespace-nowrap rounded-full border px-1.5 text-[10.5px] font-semibold", t.cls)}>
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
      <span className={cx("grid h-5 min-w-5 place-items-center rounded-full px-1 text-[11px] font-bold text-white tnum", TRIAGE_BG[level], level === 1 && "ring-2 ring-triage-1/25")}>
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
  dark: "bg-t3 text-white",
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

export function Stat({ label, value, hint, icon, tone }: {
  label: string; value: React.ReactNode; hint?: React.ReactNode; icon?: string; tone?: "warn" | "critical" | "ok";
}) {
  const color = tone === "critical" ? "text-critical" : tone === "warn" ? "text-t2" : tone === "ok" ? "text-ok" : "text-ink";
  return (
    <div className="animate-rise rounded-xl border border-line bg-surface px-4 py-3.5 shadow-card">
      <div className="flex items-center justify-between text-[12px] text-muted">
        {label}
        {icon && <Icon name={icon} size={17} className="text-faint" />}
      </div>
      <div className={cx("mt-1.5 text-[22px] font-semibold tracking-[-0.02em] tnum", color)}>{value}</div>
      {hint && <div className="mt-0.5 text-[12px] text-muted">{hint}</div>}
    </div>
  );
}

const AVATAR_TONES = ["bg-teal-50 text-teal-800", "bg-sky-50 text-sky-800", "bg-violet-50 text-violet-800", "bg-amber-50 text-amber-800", "bg-rose-50 text-rose-800", "bg-emerald-50 text-emerald-800"];
export function Avatar({ name, size = 32, className = "" }: { name: string; size?: number; className?: string }) {
  const text = name.split(/\s+/).filter((w) => /^[A-Za-z]/.test(w) && !/^(Dr\.?|RN|PharmD)$/.test(w.replace(",", ""))).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
  const tone = AVATAR_TONES[[...name].reduce((a, c) => a + c.charCodeAt(0), 0) % AVATAR_TONES.length];
  return (
    <span className={cx("grid shrink-0 place-items-center rounded-full font-semibold", tone, className)} style={{ width: size, height: size, fontSize: size * 0.36 }}>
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
            "-mb-px flex items-center gap-1.5 whitespace-nowrap border-b-2 pb-2.5 text-body font-medium transition-colors",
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
    <div className="inline-flex rounded-lg bg-well p-0.5">
      {options.map((o) => (
        <button
          key={o.id}
          onClick={() => onChange(o.id)}
          className={cx(
            "flex h-7 items-center gap-1.5 rounded-md px-2.5 text-[12px] font-medium transition-colors",
            value === o.id ? "bg-surface text-ink shadow-card" : "text-muted hover:text-ink",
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
    <label className={cx("flex h-8 items-center gap-2 rounded-lg border border-line bg-surface px-2.5 text-muted focus-within:border-primary", className)}>
      <Icon name="search" size={17} />
      <input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} className="min-w-0 flex-1 bg-transparent text-body text-ink outline-none placeholder:text-faint" />
    </label>
  );
}

export function Empty({ icon = "check_circle", title, children, action }: {
  icon?: string; title: string; children?: React.ReactNode; action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center px-6 py-12 text-center">
      <div className="grid h-12 w-12 place-items-center rounded-full bg-primary-soft text-primary">
        <Icon name={icon} size={24} />
      </div>
      <h3 className="mt-3 text-title font-semibold">{title}</h3>
      {children && <p className="mt-1 max-w-sm text-muted">{children}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function ErrorNote({ error }: { error: string }) {
  return (
    <p className="flex items-start gap-2 rounded-lg border border-critical-line bg-critical-bg px-3 py-2 text-critical">
      <Icon name="error" size={17} className="mt-px" />
      {error}
    </p>
  );
}

export function Skeleton({ className = "" }: { className?: string }) {
  return <div className={cx("animate-shimmer rounded-md bg-well", className)} />;
}

export function Field({ label, hint, children, className = "" }: { label: string; hint?: string; children: React.ReactNode; className?: string }) {
  return (
    <label className={cx("block", className)}>
      <span className="mb-1 flex items-baseline justify-between text-[12px] font-medium text-ink-2">
        {label}
        {hint && <span className="font-normal text-faint">{hint}</span>}
      </span>
      {children}
    </label>
  );
}

export const inputCls =
  "h-9 w-full rounded-lg border border-line bg-surface px-3 text-body text-ink outline-none transition-colors placeholder:text-faint focus:border-primary focus:ring-2 focus:ring-primary/10";

export function Dot({ className = "bg-ok" }: { className?: string }) {
  return <span className={cx("inline-block h-1.5 w-1.5 shrink-0 rounded-full", className)} />;
}

export function KeyValue({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-label font-semibold uppercase text-faint">{label}</dt>
      <dd className="mt-0.5 line-clamp-2 text-ink">{children}</dd>
    </div>
  );
}

/** Shared table styling: hairline rows, roomy cells, no vertical borders. */
export const tableCls =
  "w-full [&_th]:whitespace-nowrap [&_th]:px-3 [&_th]:py-2.5 [&_th]:text-left [&_th]:text-label [&_th]:font-semibold [&_th]:uppercase [&_th]:text-faint " +
  "[&_td]:px-3 [&_td]:py-2.5 [&_th:first-child]:pl-4 [&_td:first-child]:pl-4 [&_th:last-child]:pr-4 [&_td:last-child]:pr-4 [&_tbody_tr]:border-t [&_tbody_tr]:border-line";
