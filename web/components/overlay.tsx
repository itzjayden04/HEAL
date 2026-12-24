"use client";
// iOS-style overlays: a context menu (grouped rows in a frosted panel) and a sheet (side panel on
// desktop, bottom sheet on phones). Both close on Escape and on a click outside.
import { createContext, useContext, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useSheetExit } from "./motion";
import { cx, Icon, IconTile, Info } from "./ui";

/**
 * Escape belongs to the layer on top. Every open layer joins this stack in the order it opened, and only the
 * last one answers, so one Escape never closes a menu and the sheet behind it at the same time.
 */
const escapeStack: object[] = [];

export function useEscape(onEscape: () => void, active = true) {
  const latest = useRef(onEscape);
  useEffect(() => { latest.current = onEscape; });
  useEffect(() => {
    if (!active) return;
    const me = {};
    escapeStack.push(me);
    const k = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (escapeStack[escapeStack.length - 1] !== me) return; // a layer above this one owns Escape
      latest.current();
    };
    document.addEventListener("keydown", k);
    return () => {
      document.removeEventListener("keydown", k);
      const i = escapeStack.lastIndexOf(me);
      if (i >= 0) escapeStack.splice(i, 1);
    };
  }, [active]);
}

export function useClickAway<T extends HTMLElement = HTMLDivElement>(onAway: () => void, active = true) {
  const ref = useRef<T>(null);
  useEscape(onAway, active);
  useEffect(() => {
    if (!active) return;
    const h = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) onAway(); };
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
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
          className={cx("glass absolute top-[calc(100%+8px)] z-50 max-w-[calc(100vw-1.5rem)] origin-top overflow-hidden rounded-2xl p-1.5 animate-island",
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
      {title && <p className="px-2.5 pt-1 pb-1 text-caption font-semibold uppercase tracking-[0.05em] text-faint">{title}</p>}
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
        {detail && <span className="block truncate text-caption text-muted">{detail}</span>}
      </span>
      {checked && <span className="morph-in text-primary"><Icon name="check" size={18} /></span>}
    </button>
  );
}

const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

export function Sheet({ open, onClose, title, subtitle, help, children, width = 520, actions }: {
  open: boolean; onClose: () => void; title: React.ReactNode; subtitle?: React.ReactNode; help?: string; children: React.ReactNode;
  width?: number; actions?: React.ReactNode;
}) {
  const panel = useRef<HTMLElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useSheetExit(root, open);
  useEscape(onClose, open);
  // Open: focus the heading, so the sheet's name is the first thing read and Tab carries on inside it.
  // Close: put focus back where it was, so the keyboard does not land at the top of the page.
  useEffect(() => {
    if (!open) return;
    const before = document.activeElement as HTMLElement | null;
    panel.current?.querySelector<HTMLElement>("h2")?.focus();
    return () => { if (before && document.contains(before)) before.focus(); };
  }, [open]);
  // Tab stays in the sheet: without this it walks into the page behind, which the reader cannot see.
  const keepTabInside = (e: React.KeyboardEvent) => {
    if (e.key !== "Tab" || !panel.current) return;
    const stops = Array.from(panel.current.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.offsetParent !== null);
    if (!stops.length) return;
    const first = stops[0];
    const last = stops[stops.length - 1];
    const here = document.activeElement;
    const inside = stops.includes(here as HTMLElement);
    if (e.shiftKey && (here === first || !inside)) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && here === last) { e.preventDefault(); first.focus(); }
  };
  if (!open || typeof document === "undefined") return null;
  // Into <body>, so a moving page (page transitions use transforms) never clips the sheet or its backdrop.
  return createPortal(
    <div ref={root} className="fixed inset-0 z-50">
      {/* The header already has a Close button, so the backdrop is a mouse target only, not a tab stop. */}
      <button aria-label="Close" tabIndex={-1} onClick={onClose} className="absolute inset-0 bg-black/30 backdrop-blur-[2px] animate-[fade_0.25s_ease-out]" />
      <section ref={panel} role="dialog" aria-modal aria-labelledby={titleId} onKeyDown={keepTabInside} style={{ ["--w" as string]: `${width}px` }}
        className="absolute inset-x-0 bottom-0 flex max-h-[88dvh] flex-col rounded-t-[22px] bg-canvas shadow-float md:inset-y-3 md:right-3 md:left-auto md:max-h-none md:w-[var(--w)] md:max-w-[calc(100vw-1.5rem)] md:rounded-[22px] sheet-in">
        <div className="mx-auto mt-2 h-1.5 w-10 rounded-full bg-line-strong md:hidden" />
        <header className="flex items-start gap-3 px-5 pt-4 pb-3">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <h2 id={titleId} tabIndex={-1} className="min-w-0 text-heading font-bold tracking-[-0.02em] outline-none">{title}</h2>
              {help && <Info text={help} label="About this" below />}
            </div>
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
