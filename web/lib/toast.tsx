"use client";
// Toasts: a short message that pops up after an action and fades away on its own.
// Call toast("Saved") from anywhere, or toast("Moved", "info", { action: { label: "Undo", run } }).
// Every write through lib/api.ts also announces itself (see toastFor in api.ts).
// Tones keep one meaning everywhere: ok = done, info = something changed around you, warn = check this, error = it failed.
import { useEffect, useRef, useState } from "react";
import { cx, Icon } from "@/components/ui";

export type ToastTone = "ok" | "error" | "info" | "warn";
export interface ToastOptions { detail?: string; action?: { label: string; run: () => void }; icon?: string }
interface Item extends ToastOptions { id: number; text: string; tone: ToastTone; life: number; leaving?: boolean }

const listeners = new Set<(t: Item) => void>();
let seq = 0;

export function toast(text: string, tone: ToastTone = "ok", opts: ToastOptions = {}) {
  const life = tone === "error" ? 5000 : opts.action ? 5000 : opts.detail ? 3600 : 2800;
  const item = { id: ++seq, text, tone, life, ...opts };
  listeners.forEach((l) => l(item));
}

const LOOK: Record<ToastTone, { icon: string; color: string }> = {
  ok: { icon: "check_circle", color: "var(--c-green)" },
  error: { icon: "error", color: "var(--c-red)" },
  warn: { icon: "front_hand", color: "var(--c-orange)" },
  info: { icon: "info", color: "var(--c-blue)" },
};

export function Toaster() {
  const [items, setItems] = useState<Item[]>([]);
  const timers = useRef(new Map<number, ReturnType<typeof setTimeout>[]>());
  const dismiss = (id: number) => {
    timers.current.get(id)?.forEach(clearTimeout);
    setItems((l) => l.map((x) => (x.id === id ? { ...x, leaving: true } : x)));
    setTimeout(() => setItems((l) => l.filter((x) => x.id !== id)), 280);
  };
  useEffect(() => {
    const add = (t: Item) => {
      setItems((l) => [...l.filter((x) => x.text !== t.text).slice(-2), t]);
      timers.current.set(t.id, [
        setTimeout(() => setItems((l) => l.map((x) => (x.id === t.id ? { ...x, leaving: true } : x))), t.life),
        setTimeout(() => setItems((l) => l.filter((x) => x.id !== t.id)), t.life + 300),
      ]);
    };
    listeners.add(add);
    return () => { listeners.delete(add); };
  }, []);
  return (
    <div aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-20 z-[100] flex flex-col items-center gap-2 px-4 md:bottom-6">
      {items.map((t) => {
        const look = LOOK[t.tone];
        return (
          <div key={t.id} role={t.tone === "error" ? "alert" : "status"} style={{ ["--life" as string]: `${t.life}ms`, ["--tone" as string]: look.color }}
            className={cx("toast pointer-events-auto relative flex max-w-[min(460px,92vw)] items-center gap-2.5 overflow-hidden rounded-[20px] bg-island py-2 pr-2 pl-2.5 text-white shadow-[0_14px_40px_-12px_rgb(0_0_0/0.55)] dark:ring-1 dark:ring-white/15",
              t.leaving ? "toast-out" : "toast-in")}>
            <span className="toast-icon grid h-7 w-7 shrink-0 place-items-center rounded-full" style={{ color: look.color, background: `color-mix(in srgb, ${look.color} 18%, transparent)` }}>
              <Icon name={t.icon ?? look.icon} size={18} fill />
            </span>
            <span className="min-w-0 flex-1 pr-1">
              <span className="block truncate text-[13px] font-semibold">{t.text}</span>
              {t.detail && <span className="block truncate text-[11.5px] text-white/60">{t.detail}</span>}
            </span>
            {t.action && (
              <button onClick={() => { t.action!.run(); dismiss(t.id); }}
                className="fx-soft h-7 shrink-0 rounded-full bg-white/14 px-3 text-[12px] font-semibold hover:bg-white/22">{t.action.label}</button>
            )}
            <button aria-label="Dismiss" onClick={() => dismiss(t.id)} className="fx-icon grid h-7 w-7 shrink-0 place-items-center rounded-full text-white/50 hover:bg-white/10 hover:text-white">
              <Icon name="close" size={15} />
            </button>
            <span aria-hidden className="toast-life absolute inset-x-0 bottom-0 h-[2px] origin-left" style={{ background: look.color }} />
          </div>
        );
      })}
    </div>
  );
}
