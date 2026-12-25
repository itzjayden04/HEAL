"use client";
// Help and quick jump. Opened from the Help button in the top bar, by pressing / anywhere outside a text box, or
// from the account menu: jump to any page, patient or agent tool, see the keyboard shortcuts, and read the
// glossary. The glossary can be read straight through, A to Z — it used to answer only to a search box, which
// meant you had to already know the word you did not know.
import { useEffect, useMemo, useRef, useState } from "react";
import { navIcon } from "@/lib/roles";
import { useHeal } from "@/lib/store";
import { useApi } from "@/lib/useApi";
import type { Tool } from "@/lib/types";
import { GLOSSARY } from "../glossary";
import { useEscape } from "../overlay";
import { cx, Icon, Kbd } from "../ui";
import { panelKeys } from "./Customise";
import { QUEUE_SHORTCUTS } from "./focus";

const OPEN = "heal:help";
export const openHelp = () => window.dispatchEvent(new Event(OPEN));

/** The glossary in reading order, grouped by first letter. Built once: the terms do not change at runtime. */
const AZ: [string, [string, string][]][] = (() => {
  const by = new Map<string, [string, string][]>();
  for (const [term, meaning] of Object.entries(GLOSSARY)) {
    const letter = term[0].toUpperCase();
    by.set(letter, [...(by.get(letter) ?? []), [term, meaning]]);
  }
  return [...by.entries()].sort(([a], [b]) => a.localeCompare(b))
    .map(([letter, rows]) => [letter, rows.sort(([a], [b]) => a.localeCompare(b))] as [string, [string, string][]]);
})();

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
    };
    window.addEventListener(OPEN, show);
    window.addEventListener("keydown", key);
    return () => { window.removeEventListener(OPEN, show); window.removeEventListener("keydown", key); };
  }, []);
  // Escape closes Help only while Help is the layer on top (see useEscape in components/overlay.tsx).
  useEscape(() => setOpen(false), open);
  useEffect(() => { if (open) setTimeout(() => input.current?.focus(), 10); }, [open]);

  const s = q.trim().toLowerCase();
  const match = (...t: (string | undefined | null)[]) => !s || t.some((x) => x?.toLowerCase().includes(s));
  const go = (v: string, p?: string | number) => () => { setOpen(false); h.go(v, p); };

  const items = useMemo(() => {
    const pages: Item[] = [
      { id: "home", icon: "home", label: "Overview", run: go("home") },
      { id: "agent", icon: "smart_toy", label: "My agent", run: go("agent") },
      ...(h.manifest?.manifest.nav ?? []).map((n) => ({ id: n.id, icon: navIcon(n.icon), label: n.label, run: go(n.id) })),
      // "Inbox" here too: one name per destination, the same one the sidebar and the page title use.
      { id: "notifications", icon: "notifications", label: "Inbox", run: go("notifications") },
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
      <p className="px-3 pt-2 pb-1 text-caption font-semibold uppercase tracking-[0.06em] text-faint">{title}</p>
      {rows.map((r) => {
        i += 1;
        const me = i;
        return (
          <button key={r.id} data-i={me} onMouseEnter={() => setAt(me)} onClick={r.run}
            className={cx("flex w-full items-center gap-3 rounded-[10px] px-3 py-2 text-left", at === me ? "bg-primary/12" : "hover:bg-ink/[0.04]")}>
            <Icon name={r.icon} size={18} className="text-muted" />
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium">{r.label}</span>
              {r.detail && <span className="block truncate text-caption text-muted">{r.detail}</span>}
            </span>
            {at === me && <Icon name="keyboard_return" size={16} className="text-faint" />}
          </button>
        );
      })}
    </div>
  );

  // Two groups, and the second one is the point: the shortcuts used to be four parts search and panel layout,
  // with no key to sign, to reject or to move to the next item. The queue keys come from focus.ts, which is also
  // what the sign-off queue itself reads, so this list cannot say one thing while the keys do another.
  const anywhere: [string, string][] = [
    ["/", "Open this help and quick jump"],
    [`${mod} K`, "Search pages, patients, beds and jobs"],
    [panelKeys().nav, "Show or hide the menu"],
    [panelKeys().work, "Show or hide the jobs panel"],
    [panelKeys().liaison, "Open or close Chat"],
  ];

  const letters = (
    <div className="flex flex-wrap gap-1 pb-2">
      {AZ.map(([letter]) => (
        <button key={letter} onClick={() => list.current?.querySelector(`#gl-${letter}`)?.scrollIntoView({ behavior: "smooth", block: "start" })}
          className="fx-toggle grid h-7 w-7 place-items-center rounded-[8px] bg-well text-caption font-semibold text-ink-2 hover:bg-primary/12 hover:text-primary">
          {letter}
        </button>
      ))}
    </div>
  );

  return (
    <div className="fixed inset-0 z-[70] flex items-start justify-center px-3 pt-[10vh]">
      <button aria-label="Close help" onClick={() => setOpen(false)} className="absolute inset-0 bg-black/30 backdrop-blur-[2px]" />
      <section role="dialog" aria-modal aria-label="Help and quick jump" className="glass relative flex max-h-[76vh] w-full max-w-[620px] flex-col overflow-hidden rounded-[22px] animate-island">
        <label className="focus-ring flex h-14 shrink-0 items-center gap-3 border-b border-line/70 px-4">
          <Icon name="search" size={20} className="text-faint" />
          <input ref={input} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Jump to a page, patient or tool, or look up a term"
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") { e.preventDefault(); setAt((a) => Math.min(flat.length - 1, a + 1)); }
              if (e.key === "ArrowUp") { e.preventDefault(); setAt((a) => Math.max(0, a - 1)); }
              if (e.key === "Enter" && flat[at]) flat[at].run();
            }}
            className="min-w-0 flex-1 bg-transparent text-title outline-none placeholder:text-faint" />
          <Kbd>Esc</Kbd>
        </label>
        <div ref={list} className="min-h-0 flex-1 overflow-y-auto p-2 scrollbar-thin">
          {section("Go to", items.pages)}
          {section("Patients", items.patients)}
          {section(s ? "Agent tools" : "Your agent's tools", items.toolItems)}
          {terms.length > 0 && (
            <div className="pb-1">
              <p className="px-3 pt-2 pb-1 text-caption font-semibold uppercase tracking-[0.06em] text-faint">What it means</p>
              {terms.map(([k, v]) => (
                <div key={k} className="rounded-[10px] px-3 py-2"><p className="font-medium">{k}</p><p className="text-body text-muted">{v}</p></div>
              ))}
            </div>
          )}
          {s && !flat.length && !terms.length && <p className="px-3 py-6 text-center text-muted">Nothing matches “{q}”.</p>}
          {!s && (
            <>
              <div className="grid gap-x-6 gap-y-1.5 border-t border-line/70 px-3 pt-3 pb-3 sm:grid-cols-2">
                <p className="col-span-full pb-1 text-caption font-semibold uppercase tracking-[0.06em] text-faint">Anywhere</p>
                {anywhere.map(([k, d]) => (
                  <p key={k} className="flex items-center justify-between gap-3 text-body"><span className="text-ink-2">{d}</span><Kbd className="ml-0 inline whitespace-nowrap">{k}</Kbd></p>
                ))}
                <p className="col-span-full pt-2 pb-1 text-caption font-semibold uppercase tracking-[0.06em] text-faint">In the sign-off queue</p>
                {QUEUE_SHORTCUTS.map(([k, d]) => (
                  <p key={k} className="flex items-center justify-between gap-3 text-body"><span className="text-ink-2">{d}</span><Kbd className="ml-0 inline whitespace-nowrap">{k}</Kbd></p>
                ))}
              </div>
              <div className="border-t border-line/70 px-3 pt-3 pb-2">
                <p className="pb-2 text-caption font-semibold uppercase tracking-[0.06em] text-faint">Glossary A–Z</p>
                {letters}
                {AZ.map(([letter, rows]) => (
                  <section key={letter} id={`gl-${letter}`} className="scroll-mt-2 pt-2">
                    <p className="border-b border-line/70 pb-1 text-caption font-semibold text-primary">{letter}</p>
                    {rows.map(([term, meaning]) => (
                      <div key={term} className="py-1.5">
                        <p className="font-medium">{term}</p>
                        <p className="text-body text-muted">{meaning}</p>
                      </div>
                    ))}
                  </section>
                ))}
                <p className="pt-3 text-caption text-muted">The <Icon name="info" size={13} className="align-[-2px]" /> buttons on a page explain the same terms where they appear.</p>
              </div>
            </>
          )}
        </div>
      </section>
    </div>
  );
}
