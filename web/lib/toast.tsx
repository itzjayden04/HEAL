"use client";
// Toasts: a short message that pops up after an action and fades away on its own.
// Call toast("Saved") from anywhere. Every write through lib/api.ts also announces itself (see toastFor in api.ts).
import { useEffect, useState } from "react";
import { cx, Icon } from "@/components/ui";

export type ToastTone = "ok" | "error" | "info" | "warn";
interface Item { id: number; text: string; tone: ToastTone; leaving?: boolean }

const listeners = new Set<(t: Item) => void>();
let seq = 0;

export function toast(text: string, tone: ToastTone = "ok") {
  const item = { id: ++seq, text, tone };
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
  useEffect(() => {
    const add = (t: Item) => {
      setItems((l) => [...l.filter((x) => x.text !== t.text).slice(-2), t]);
      const life = t.tone === "error" ? 4500 : 2600;
      setTimeout(() => setItems((l) => l.map((x) => (x.id === t.id ? { ...x, leaving: true } : x))), life);
      setTimeout(() => setItems((l) => l.filter((x) => x.id !== t.id)), life + 300);
    };
    listeners.add(add);
    return () => { listeners.delete(add); };
  }, []);
  return (
    <div aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-20 z-[100] flex flex-col items-center gap-2 px-4 md:bottom-6">
      {items.map((t) => (
        <div key={t.id} role={t.tone === "error" ? "alert" : "status"}
          className={cx("pointer-events-auto flex max-w-[min(440px,92vw)] items-center gap-2.5 rounded-full bg-island py-2 pr-4 pl-2.5 text-[13px] font-semibold text-white shadow-[0_14px_40px_-12px_rgb(0_0_0/0.55)] dark:ring-1 dark:ring-white/15",
            t.leaving ? "toast-out" : "animate-island")}>
          <span style={{ color: LOOK[t.tone].color }}><Icon name={LOOK[t.tone].icon} size={19} fill /></span>
          <span className="min-w-0 truncate">{t.text}</span>
        </div>
      ))}
    </div>
  );
}
