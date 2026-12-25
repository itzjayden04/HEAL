"use client";
// What a screen shows while its data is on the way: the shape of the thing itself, never a spinner or "Loading…".
// The light that passes over them is .skeleton in app/globals.css.
import { cx, Skeleton } from "./ui";

/** Said once to a screen reader; the bones themselves are hidden from it. */
function Wait({ label = "Loading", className, children }: { label?: string; className?: string; children: React.ReactNode }) {
  return <div role="status" aria-busy className={cx("skeleton-in", className)}><span className="sr-only">{label}</span>{children}</div>;
}
const WIDTH = ["w-[62%]", "w-[48%]", "w-[70%]", "w-[54%]", "w-[66%]", "w-[44%]"];

/** List rows: a tile or a face, a line and a shorter line, and a small mark at the end. */
export function SkeletonRows({ n = 5, round = false, tile = true, className = "p-3" }: { n?: number; round?: boolean; tile?: boolean; className?: string }) {
  return (
    <Wait className={cx("space-y-1", className)}>
      {Array.from({ length: n }, (_, i) => (
        <div key={i} className="flex items-center gap-3 py-2" style={{ opacity: 1 - (i / n) * 0.55 }}>
          {tile && <Skeleton className={cx("h-9 w-9 shrink-0", round ? "rounded-full" : "rounded-[10px]")} />}
          <div className="min-w-0 flex-1 space-y-2"><Skeleton className={cx("h-3.5", WIDTH[i % 6])} /><Skeleton className={cx("h-2.5", WIDTH[(i + 3) % 6])} /></div>
          <Skeleton className="h-5 w-12 shrink-0 rounded-full" />
        </div>
      ))}
    </Wait>
  );
}

/** A form on its way: a label and its field, a few times. */
export function SkeletonForm({ n = 4 }: { n?: number }) {
  return (
    <Wait className="space-y-5">
      {Array.from({ length: n }, (_, i) => (
        <div key={i} className="space-y-2"><Skeleton className="h-3 w-28" />
          {i % 2 ? <div className="flex flex-wrap gap-2">{["w-20", "w-28", "w-24", "w-16"].map((w) => <Skeleton key={w} className={cx("h-9 rounded-full", w)} />)}</div> : <Skeleton className="h-10 rounded-[10px]" />}
        </div>
      ))}
    </Wait>
  );
}

/** A conversation: bubbles from both sides. */
export function SkeletonChat() {
  return (
    <Wait className="space-y-4">
      {[["w-[58%]", 0], ["w-[42%]", 1], ["w-[66%]", 0], ["w-[34%]", 1]].map(([w, mine], i) => (
        <div key={i} className={cx("flex items-end gap-2", mine ? "justify-end" : "")}>
          {!mine && <Skeleton className="h-8 w-8 shrink-0 rounded-full" />}
          <Skeleton className={cx("h-10 rounded-[18px]", w as string)} />
        </div>
      ))}
    </Wait>
  );
}

/** A vertical history: dots on a line. */
export function SkeletonTimeline({ n = 4 }: { n?: number }) {
  return (
    <Wait className="space-y-4 pt-1">
      {Array.from({ length: n }, (_, i) => (
        <div key={i} className="flex gap-3"><Skeleton className="mt-1 h-3 w-3 shrink-0 rounded-full" /><div className="flex-1 space-y-2"><Skeleton className={cx("h-3.5", WIDTH[i % 6])} /><Skeleton className="h-2.5 w-24" /></div></div>
      ))}
    </Wait>
  );
}

const Bones = ({ className, children }: { className?: string; children?: React.ReactNode }) => <div className={cx("rounded-card bg-surface p-4 shadow-card", className)}>{children}</div>;
const Rows = ({ n }: { n: number }) => <SkeletonRows n={n} className="" />;

const LISTS = new Set(["approvals", "tasks", "notifications", "patients", "worklist", "verify", "requests", "discharges"]);
const TABLES = new Set(["activity", "audit", "knowledge", "formulary", "ed-board", "my-patients", "staff", "governance", "arrivals"]);

/** The whole page, in roughly the shape of the page that is coming. */
export function PageSkeleton({ view }: { view: string }) {
  const head = (
    <div className="mb-6 flex items-center gap-3.5">
      {view !== "home" && <Skeleton className="hidden h-[52px] w-[52px] rounded-[15px] sm:block" />}
      <div className="space-y-2.5"><Skeleton className="h-3 w-32" /><Skeleton className="h-7 w-56" /></div>
    </div>
  );
  const strip = <div className="mb-5 grid grid-cols-2 gap-4 rounded-card tint tint-fill p-4 shadow-card @2xl/page:grid-cols-4">{[0, 1, 2, 3].map((i) => <div key={i} className="space-y-2"><Skeleton className="h-3 w-20" /><Skeleton className="h-6 w-12" /></div>)}</div>;
  if (view === "beds" || view === "ward") return (
    <Wait>{head}{strip}<div className="grid gap-3 grid-fill-52">{Array.from({ length: 12 }, (_, i) => <Bones key={i}><Skeleton className="h-4 w-16" /><Skeleton className="mt-3 h-3 w-28" /><Skeleton className="mt-2 h-3 w-20" /></Bones>)}</div></Wait>
  );
  if (LISTS.has(view)) return (
    <Wait>{head}{strip}<div className="grid items-start gap-5 @4xl/page:grid-golden-list"><Bones><Rows n={6} /></Bones>
      <Bones className="hidden space-y-4 @4xl/page:block"><Skeleton className="h-16 rounded-[14px]" /><Skeleton className="h-4 w-[60%]" /><Skeleton className="h-4 w-[45%]" /><Skeleton className="h-28 rounded-[14px]" /><Skeleton className="h-9 w-40 rounded-full" /></Bones></div></Wait>
  );
  if (TABLES.has(view)) return <Wait>{head}{strip}<Bones><Rows n={8} /></Bones></Wait>;
  return (
    <Wait>{head}
      <div className="grid items-start gap-5 @4xl/page:grid-golden">
        <div className="tint tint-fill space-y-4 rounded-card p-5 shadow-card"><Skeleton className="h-4 w-40" /><Skeleton className="h-64 rounded-[16px]" /><Skeleton className="h-3 rounded-full" /></div>
        <div className="space-y-5"><Bones className="space-y-3"><Skeleton className="h-4 w-28" /><Skeleton className="h-20 rounded-[14px]" /></Bones><Bones><Rows n={4} /></Bones></div>
      </div>
    </Wait>
  );
}

/** Before anyone is known to be signed in: the top bar, the menu and a page, in place. */
export function ShellSkeleton() {
  return (
    <div role="status" aria-busy className="frame-fill flex h-dvh flex-col">
      <span className="sr-only">Opening HEAL</span>
      <div className="tint flex h-14 shrink-0 items-center justify-between gap-3 px-3 md:px-5"><Skeleton className="hidden h-9 w-[300px] rounded-[10px] lg:block" /><Skeleton className="h-9 w-[230px] rounded-full" /><Skeleton className="h-9 w-9 rounded-full" /></div>
      <div className="flex min-h-0 flex-1">
        <div className="tint hidden w-[68px] shrink-0 space-y-3 px-3 pt-6 md:block wide:w-60">
          {Array.from({ length: 9 }, (_, i) => <div key={i} className="flex h-8 items-center gap-3 px-2"><Skeleton className="h-7 w-7 shrink-0 rounded-[8px]" /><Skeleton className={cx("hidden h-3.5 wide:block", WIDTH[i % 6])} /></div>)}
        </div>
        <div className="page-wash min-w-0 flex-1 overflow-hidden rounded-t-[18px] md:rounded-tl-[22px] md:rounded-tr-none">
          <div className="@container/page mx-auto max-w-[1440px] px-4 pt-5 md:px-6 md:pt-6 xl:px-8 xl:pt-7"><PageSkeleton view="home" /></div>
        </div>
      </div>
    </div>
  );
}
