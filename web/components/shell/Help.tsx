"use client";
// Help and quick jump. Press / anywhere (outside a text box) to open it: jump to any page, patient or agent tool,
// see the keyboard shortcuts, and look up what a term means.
import { useEffect, useMemo, useRef, useState } from "react";
import { navIcon } from "@/lib/roles";
import { useHeal } from "@/lib/store";
import { useApi } from "@/lib/useApi";
import type { Tool } from "@/lib/types";
import { GLOSSARY } from "../glossary";
import { cx, Icon, Kbd } from "../ui";

const OPEN = "heal:help";
export const openHelp = () => window.dispatchEvent(new Event(OPEN));

const typing = (el: EventTarget | null) => {
  const t = el as HTMLElement | null;
  return !!t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable);
};

interface Item { id: string; icon: string; label: string; detail?: string; run: () => void }

export function HelpSheet() {
  const h = useHeal();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [at, setAt] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const { data: tools } = useApi<Tool[]>(open ? "/api/tools" : null);
  const mod = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl";

  useEffect(() => {
    const show = () => { setOpen(true); setQ(""); setAt(0); };
    const key = (e: KeyboardEvent) => {
      if (e.key === "/" && !e.metaKey && !e.ctrlKey && !e.altKey && !typing(e.target)) { e.preventDefault(); show(); }
      else if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener(OPEN, show);
    window.addEventListener("keydown", key);
    return () => { window.removeEventListener(OPEN, show); window.removeEventListener("keydown", key); };
  }, []);
  useEffect(() => { if (open) setTimeout(() => input.current?.focus(), 10); }, [open]);

  const s = q.trim().toLowerCase();
  const match = (...t: (string | undefined | null)[]) => !s || t.some((x) => x?.toLowerCase().includes(s));
  const go = (v: string, p?: string | number) => () => { setOpen(false); h.go(v, p); };

  const items = useMemo(() => {
    const pages: Item[] = [
      { id: "home", icon: "home", label: "Overview", run: go("home") },
      { id: "agent", icon: "smart_toy", label: "My agent", run: go("agent") },
      ...(h.manifest?.manifest.nav ?? []).map((n) => ({ id: n.id, icon: navIcon(n.icon), label: n.label, run: go(n.id) })),
      { id: "notifications", icon: "notifications", label: "Notifications", run: go("notifications") },
    ].filter((i, k, a) => a.findIndex((x) => x.id === i.id) === k && match(i.label));
    const patients: Item[] = s ? h.patients.filter((p) => match(p.full_name, p.mrn)).slice(0, 5)
      .map((p) => ({ id: `p${p.id}`, icon: "person", label: p.full_name, detail: p.mrn, run: go("patient", p.id) })) : [];
    const mine = new Set(h.manifest?.manifest.tools ?? []);
    const toolItems: Item[] = (tools ?? []).filter((t) => mine.has(t.name) && match(t.display_name, t.description)).slice(0, s ? 6 : 4)
      .map((t) => ({ id: `t${t.name}`, icon: "bolt", label: t.display_name, detail: t.description, run: go("agent", t.name) }));
    return { pages, patients, toolItems };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s, h.manifest, h.patients, tools]);
  const flat = [...items.pages, ...items.patients, ...items.toolItems];
  const terms = Object.entries(GLOSSARY).filter(([k, v]) => s && (k.toLowerCase().includes(s) || v.toLowerCase().includes(s))).slice(0, 6);

  useEffect(() => { setAt(0); }, [s]);
  useEffect(() => { list.current?.querySelector(`[data-i="${at}"]`)?.scrollIntoView({ block: "nearest" }); }, [at]);
  if (!open) return null;

  let i = -1;
  const section = (title: string, rows: Item[]) => rows.length > 0 && (
    <div className="pb-1">
      <p className="px-3 pt-2 pb-1 text-[11px] font-semibold uppercase tracking-[0.06em] text-faint">{title}</p>
      {rows.map((r) => {
        i += 1;
        const me = i;
        return (
          <button key={r.id} data-i={me} onMouseEnter={() => setAt(me)} onClick={r.run}
            className={cx("flex w-full items-center gap-3 rounded-[10px] px-3 py-2 text-left", at === me ? "bg-primary/12" : "hover:bg-ink/[0.04]")}>
            <Icon name={r.icon} size={18} className="text-muted" />
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium">{r.label}</span>
              {r.detail && <span className="block truncate text-[12px] text-muted">{r.detail}</span>}
            </span>
            {at === me && <Icon name="keyboard_return" size={16} className="text-faint" />}
          </button>
        );
      })}
    </div>
  );

  const keys: [string, string][] = [
    ["/", "Open this help and quick jump"], [`${mod} K`, "Search patients"], [`${mod} B`, "Show or hide navigation"],
    [`${mod} J`, "Show or hide the bottom panel"], [`${mod} ${mod === "⌘" ? "⌥" : "Alt"} B`, "Show or hide Liaison chat"], ["Esc", "Close a sheet or menu"],
  ];

  return (
    <div className="fixed inset-0 z-[70] flex items-start justify-center px-3 pt-[10vh]">
      <button aria-label="Close help" onClick={() => setOpen(false)} className="absolute inset-0 bg-black/30 backdrop-blur-[2px]" />
      <section role="dialog" aria-modal aria-label="Help and quick jump" className="material-thick relative flex max-h-[76vh] w-full max-w-[620px] flex-col overflow-hidden rounded-[22px] shadow-float animate-island">
        <label className="flex h-14 shrink-0 items-center gap-3 border-b border-line/70 px-4">
          <Icon name="search" size={20} className="text-faint" />
          <input ref={input} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Jump to a page, patient or tool, or look up a term"
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") { e.preventDefault(); setAt((a) => Math.min(flat.length - 1, a + 1)); }
              if (e.key === "ArrowUp") { e.preventDefault(); setAt((a) => Math.max(0, a - 1)); }
              if (e.key === "Enter" && flat[at]) flat[at].run();
            }}
            className="min-w-0 flex-1 bg-transparent text-[15px] outline-none placeholder:text-faint" />
          <Kbd>Esc</Kbd>
        </label>
        <div ref={list} className="min-h-0 flex-1 overflow-y-auto p-2 scrollbar-thin">
          {section("Go to", items.pages)}
          {section("Patients", items.patients)}
          {section(s ? "Agent tools" : "Your agent's tools", items.toolItems)}
          {terms.length > 0 && (
            <div className="pb-1">
              <p className="px-3 pt-2 pb-1 text-[11px] font-semibold uppercase tracking-[0.06em] text-faint">What it means</p>
              {terms.map(([k, v]) => (
                <div key={k} className="rounded-[10px] px-3 py-2"><p className="font-medium">{k}</p><p className="text-[12.5px] text-muted">{v}</p></div>
              ))}
            </div>
          )}
          {s && !flat.length && !terms.length && <p className="px-3 py-6 text-center text-muted">Nothing matches “{q}”.</p>}
          {!s && (
            <div className="grid gap-x-6 gap-y-1.5 border-t border-line/70 px-3 pt-3 pb-2 sm:grid-cols-2">
              <p className="col-span-full pb-1 text-[11px] font-semibold uppercase tracking-[0.06em] text-faint">Keyboard shortcuts</p>
              {keys.map(([k, d]) => (
                <p key={k} className="flex items-center justify-between gap-3 text-[13px]"><span className="text-ink-2">{d}</span><Kbd className="ml-0 inline">{k}</Kbd></p>
              ))}
              <p className="col-span-full pt-2 text-[12px] text-muted">Tip: the <Icon name="info" size={13} className="align-[-2px]" /> buttons explain medical and system terms. Type a term above to look it up.</p>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
