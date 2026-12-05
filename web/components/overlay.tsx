"use client";
// iOS-style overlays: a context menu (grouped rows in a frosted panel) and a sheet (side panel on
// desktop, bottom sheet on phones). Both close on Escape and on a click outside.
import { createContext, useContext, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { cx, Icon, IconTile } from "./ui";

export function useClickAway<T extends HTMLElement = HTMLDivElement>(onAway: () => void, active = true) {
  const ref = useRef<T>(null);
  useEffect(() => {
    if (!active) return;
    const h = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) onAway(); };
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") onAway(); };
    document.addEventListener("mousedown", h);
    document.addEventListener("keydown", k);
    return () => { document.removeEventListener("mousedown", h); document.removeEventListener("keydown", k); };
  }, [onAway, active]);
  return ref;
}

const MenuCtx = createContext<() => void>(() => {});

export function Menu({ trigger, children, align = "right", width = 280, label }: {
  trigger: (open: boolean) => React.ReactNode; children: React.ReactNode; align?: "left" | "right"; width?: number; label: string;
}) {
  const [open, setOpen] = useState(false);
  const ref = useClickAway(() => setOpen(false), open);
  return (
    <div ref={ref} className="relative">
      <button aria-label={label} aria-expanded={open} aria-haspopup="menu" onClick={() => setOpen(!open)} className="block transition-transform active:scale-95">
        {trigger(open)}
      </button>
      {open && (
        <div role="menu" style={{ width }}
          className={cx("material-thick absolute top-[calc(100%+8px)] z-50 max-w-[calc(100vw-1.5rem)] origin-top overflow-hidden rounded-2xl p-1.5 shadow-float animate-island",
            align === "right" ? "right-0 origin-top-right" : "left-0 origin-top-left")}>
          <MenuCtx.Provider value={() => setOpen(false)}>{children}</MenuCtx.Provider>
        </div>
      )}
    </div>
  );
}

export function MenuSection({ title, children }: { title?: string; children: React.ReactNode }) {
  return (
    <div className="border-b border-line/70 py-1 last:border-0">
      {title && <p className="px-2.5 pt-1 pb-1 text-[11px] font-semibold uppercase tracking-[0.05em] text-faint">{title}</p>}
      {children}
    </div>
  );
}

export function MenuItem({ icon, label, detail, onClick, destructive, checked, tile, disabled }: {
  icon?: string; label: React.ReactNode; detail?: React.ReactNode; onClick?: () => void; destructive?: boolean;
  checked?: boolean; tile?: boolean; disabled?: boolean;
}) {
  const close = useContext(MenuCtx);
  return (
    <button role="menuitem" disabled={disabled} onClick={() => { onClick?.(); close(); }}
      className={cx("group/mi flex w-full items-center gap-2.5 rounded-[10px] px-2.5 py-2 text-left text-body transition-[background-color,transform] hover:bg-ink/[0.06] active:scale-[0.98] disabled:opacity-40",
        destructive ? "fx-danger text-critical" : "text-ink")}>
      {icon && <span className="transition-transform duration-300 group-hover/mi:translate-x-0.5 group-hover/mi:scale-110">{tile ? <IconTile icon={icon} size={24} /> : <Icon name={icon} size={19} className={destructive ? "" : "text-muted"} />}</span>}
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">{label}</span>
        {detail && <span className="block truncate text-[12px] text-muted">{detail}</span>}
      </span>
      {checked && <span className="morph-in text-primary"><Icon name="check" size={18} /></span>}
    </button>
  );
}

export function Sheet({ open, onClose, title, subtitle, children, width = 520, actions }: {
  open: boolean; onClose: () => void; title: React.ReactNode; subtitle?: React.ReactNode; children: React.ReactNode;
  width?: number; actions?: React.ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", k);
    return () => document.removeEventListener("keydown", k);
  }, [open, onClose]);
  if (!open || typeof document === "undefined") return null;
  // Into <body>, so a moving page (page transitions use transforms) never clips the sheet or its backdrop.
  return createPortal(
    <div className="fixed inset-0 z-50">
      <button aria-label="Close" onClick={onClose} className="absolute inset-0 bg-black/30 backdrop-blur-[2px] animate-[fade_0.25s_ease-out]" />
      <section role="dialog" aria-modal style={{ ["--w" as string]: `${width}px` }}
        className="absolute inset-x-0 bottom-0 flex max-h-[88dvh] flex-col rounded-t-[22px] bg-canvas shadow-float md:inset-y-3 md:right-3 md:left-auto md:max-h-none md:w-[var(--w)] md:max-w-[calc(100vw-1.5rem)] md:rounded-[22px] sheet-in">
        <div className="mx-auto mt-2 h-1.5 w-10 rounded-full bg-line-strong md:hidden" />
        <header className="flex items-start gap-3 px-5 pt-4 pb-3">
          <div className="min-w-0 flex-1">
            <h2 className="text-heading font-bold tracking-[-0.02em]">{title}</h2>
            {subtitle && <p className="mt-0.5 text-muted">{subtitle}</p>}
          </div>
          {actions}
          <button aria-label="Close" onClick={onClose} className="fx-icon grid h-8 w-8 place-items-center rounded-full bg-well text-muted hover:text-ink">
            <Icon name="close" size={18} />
          </button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-6 scrollbar-thin">{children}</div>
      </section>
    </div>,
    document.body,
  );
}
