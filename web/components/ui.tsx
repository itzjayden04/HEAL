// Small presentational building blocks. Restyle here, not in every panel.
import type { Tier } from "@/lib/types";

export function Card({ title, action, children, className = "" }: {
  title?: string; action?: React.ReactNode; children: React.ReactNode; className?: string;
}) {
  return (
    <section className={`rounded-lg border border-line bg-surface ${className}`}>
      {title && (
        <header className="flex items-center justify-between border-b border-line px-4 py-3">
          <h2 className="text-sm font-semibold">{title}</h2>
          {action}
        </header>
      )}
      <div className="p-4">{children}</div>
    </section>
  );
}

const TIER_STYLE: Record<Tier, { label: string; cls: string }> = {
  T0: { label: "Read", cls: "bg-slate-100 text-slate-600" },
  T1: { label: "Auto", cls: "bg-auto-bg text-auto" },
  T2: { label: "Needs approval", cls: "bg-suggest-bg text-suggest" },
  T3: { label: "Human only", cls: "bg-slate-800 text-white" },
};

export function TierBadge({ tier }: { tier: Tier }) {
  const t = TIER_STYLE[tier];
  return (
    <span className={`inline-flex items-center whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium ${t.cls}`}>
      {tier} {t.label}
    </span>
  );
}

const TRIAGE: Record<number, string> = {
  1: "bg-red-600 text-white", 2: "bg-orange-500 text-white", 3: "bg-yellow-400 text-slate-900",
  4: "bg-green-500 text-white", 5: "bg-blue-500 text-white",
};

export function TriagePill({ level }: { level: number | null }) {
  if (!level) return <span className="text-xs text-muted">Not triaged</span>;
  return <span title={`Triage level ${level}`} className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold ${TRIAGE[level]}`}>L{level}</span>;
}

export function StatusPill({ status }: { status: string }) {
  const cls: Record<string, string> = {
    free: "bg-ok-bg text-ok", done: "bg-ok-bg text-ok", approved: "bg-ok-bg text-ok",
    occupied: "bg-slate-100 text-slate-700", in_progress: "bg-teal-50 text-primary", in_treatment: "bg-teal-50 text-primary",
    cleaning: "bg-blue-50 text-blue-700", waiting: "bg-suggest-bg text-suggest", pending: "bg-suggest-bg text-suggest",
    blocked: "bg-slate-200 text-slate-600", rejected: "bg-critical-bg text-critical",
  };
  return (
    <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${cls[status] ?? "bg-slate-100 text-slate-600"}`}>
      {status.replace("_", " ")}
    </span>
  );
}

export function Empty({ children }: { children: React.ReactNode }) {
  return <p className="py-6 text-center text-sm text-muted">{children}</p>;
}

export function ErrorNote({ error }: { error: string }) {
  return <p className="rounded-md bg-critical-bg px-3 py-2 text-sm text-critical">{error}</p>;
}

// Static map so Tailwind can see every class at build time.
export const ROLE_COLOR: Record<string, string> = {
  sky: "bg-sky-100 text-sky-800", orange: "bg-orange-100 text-orange-800", rose: "bg-rose-100 text-rose-800",
  violet: "bg-violet-100 text-violet-800", emerald: "bg-emerald-100 text-emerald-800", teal: "bg-teal-100 text-teal-800",
};
