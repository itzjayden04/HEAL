"use client";
// On phones and tablets the side panels (Liaison, the jobs panel) slide over the page instead of squeezing it.
// Tablet: a column from the side the person docked it on, under the top bar, with the page dimmed behind it.
// Phone: the chat fills the screen; the jobs panel is a bottom sheet. Escape or a tap on the dimmed page closes it.
import { useEffect } from "react";
import type { Device } from "@/lib/device";
import type { Slot } from "@/lib/layout";
import { cx } from "../ui";

export function Floating({ side, device, full = false, onClose, label, children }: {
  side: Slot; device: Device; full?: boolean; onClose: () => void; label: string; children: React.ReactNode;
}) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", k);
    // The page behind must not scroll while a panel covers it.
    const main = document.getElementById("main");
    const prev = main?.style.overflowY;
    if (main) main.style.overflowY = "hidden";
    return () => { document.removeEventListener("keydown", k); if (main) main.style.overflowY = prev ?? ""; };
  }, [onClose]);
  const phone = device === "phone";
  const box = phone
    ? full ? "inset-0 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] sheet-in"
      : "inset-x-0 bottom-0 h-[80dvh] overflow-hidden rounded-t-[22px] pb-[env(safe-area-inset-bottom)] sheet-in"
    : cx("inset-y-0 w-[min(420px,88vw)] shadow-float", side === "left" ? "left-0 slide-from-left" : "right-0 slide-from-right");
  return (
    <div className={cx("fixed inset-x-0 bottom-0", phone ? "top-0 z-50" : "top-14 z-30")}>
      <button aria-label={`Close ${label}`} tabIndex={-1} onClick={onClose} className="absolute inset-0 bg-black/25 backdrop-blur-[2px] animate-[fade_0.25s_ease-out]" />
      <div role="dialog" aria-label={label} className={cx("absolute flex flex-col bg-canvas", box)}>{children}</div>
    </div>
  );
}
