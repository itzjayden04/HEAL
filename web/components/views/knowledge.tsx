"use client";
// Knowledge: the shared reference library every HEAL agent reads before it answers or drafts (api/app/knowledge.py).
// Staff can browse it and search it with the same search the agents use, so they see exactly what an agent was given.
import { useEffect, useMemo, useState } from "react";
import { api } from "@/lib/api";
import { useHeal } from "@/lib/store";
import { useApi, useLatest } from "@/lib/useApi";
import { Card, cx, Empty, ErrorNote, Icon, PageHeader, SearchInput, Segmented, Skeleton } from "../ui";

interface Doc {
  doc: string; title: string; area: string; sources: string; roles: string[]; generated: boolean;
  sections: { id: string; heading: string }[];
}
interface Library { documents: Doc[]; count: number; sections: number; written: number }
interface Hit { id: string; doc: string; title: string; heading: string; text: string; area: string; sources: string; score: number }
interface FullDoc { doc: string; title: string; area: string; sources: string; sections: { id: string; heading: string; text: string }[] }

type Scope = "mine" | "all";

export function Knowledge() {
  const { role } = useHeal();
  const { data, error, loading } = useApi<Library>("/api/knowledge");
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<Hit[] | null>(null);
  const [searchError, setSearchError] = useState<string | null>(null);
  const latest = useLatest();
  const [scope, setScope] = useState<Scope>("mine");
  const [open, setOpen] = useState<string | null>(null);

  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) { latest.cancel(); setHits(null); setSearchError(null); return; }
    const t = setTimeout(() => {
      const mine = latest.start();
      api<Hit[]>(`/api/knowledge/search?q=${encodeURIComponent(term)}&k=8&role=${encodeURIComponent(role)}`)
        // A search that failed is not a library with nothing in it: say so, and never let an older
        // search land on top of a newer one.
        .then((r) => { if (mine()) { setHits(r); setSearchError(null); } })
        .catch((e) => { if (mine()) { setHits(null); setSearchError((e as Error).message); } });
    }, 250);
    return () => clearTimeout(t);
  }, [q, role]);

  const docs = data?.documents ?? [];
  const mine = docs.filter((d) => d.roles.includes(role) || d.roles.includes("all"));
  const shown = scope === "mine" && mine.length ? mine : docs;
  const areas = useMemo(() => {
    const m = new Map<string, Doc[]>();
    for (const d of shown) m.set(d.area, [...(m.get(d.area) ?? []), d]);
    return [...m.entries()];
  }, [shown]);

  return (
    <>
      <PageHeader eyebrow="Shared by every agent" title="Knowledge" info="Knowledge base"
        subtitle="The reference library every HEAL agent reads before it answers or drafts. Search it the same way your agent does." />
      {/* No figures row here: how many subjects the library holds changes nobody's next step, and the
          counts it showed are already on the filter below. The search box is the first thing wanted. */}
      <Card bodyClass="">
        <div className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-3">
          <SearchInput value={q} onChange={setQ} placeholder="Ask like you would ask your agent, e.g. PPH bundle, metformin and contrast" className="w-full sm:flex-1" />
          {!hits && <Segmented value={scope} onChange={setScope} options={[{ id: "mine", label: "For my role", count: mine.length }, { id: "all", label: "Everything", count: docs.length }]} />}
        </div>
        {error && <div className="p-4"><ErrorNote error={error} /></div>}
        {/* A search that failed is not a library with nothing in it. Say which it was. */}
        {searchError && <div className="p-4"><ErrorNote error={`Search did not answer, so these are not results. ${searchError}`} /></div>}
        {loading && !data && <div className="space-y-2 p-4">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-10" />)}</div>}
        {hits && (hits.length === 0
          ? <Empty icon="search_off" title="Nothing in the library fits">Try other words, or an abbreviation such as NEWS2, DKA or PPH.</Empty>
          : <ul className="stagger divide-y divide-line">{hits.map((h) => <HitRow key={h.id} h={h} open={open === h.id} onToggle={() => setOpen(open === h.id ? null : h.id)} />)}</ul>)}
        {!hits && !searchError && areas.map(([area, list]) => (
          <section key={area}>
            <p className="bg-canvas/70 px-4 py-1.5 text-label font-semibold uppercase text-muted">{area} · {list.length}</p>
            <ul className="divide-y divide-line">{list.map((d) => <DocRow key={d.doc} d={d} open={open === d.doc} onToggle={() => setOpen(open === d.doc ? null : d.doc)} />)}</ul>
          </section>
        ))}
      </Card>
      <p className="mt-3 text-caption text-faint">General guidance with its sources named. The patient&apos;s own record, local protocol and the clinician responsible come first.</p>
    </>
  );
}

function HitRow({ h, open, onToggle }: { h: Hit; open: boolean; onToggle: () => void }) {
  return (
    <li>
      <button onClick={onToggle} className={cx("flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-canvas", open && "bg-canvas")}>
        <Icon name="article" size={18} className="shrink-0 text-primary" />
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium">{h.heading}</span>
          <span className="block truncate text-caption text-muted">{h.title} · {h.area}</span>
        </span>
        <Icon name={open ? "expand_less" : "expand_more"} size={18} className="text-faint" />
      </button>
      {open && (
        <div className="px-4 pb-4 pl-11 animate-rise">
          <p className="text-body">{h.text}</p>
          <p className="mt-2 flex items-start gap-1 text-caption text-muted"><Icon name="format_quote" size={14} className="mt-px" />{h.sources}</p>
        </div>
      )}
    </li>
  );
}

function DocRow({ d, open, onToggle }: { d: Doc; open: boolean; onToggle: () => void }) {
  const [full, setFull] = useState<FullDoc | null>(null);
  useEffect(() => { if (open && !full) api<FullDoc>(`/api/knowledge/${encodeURIComponent(d.doc)}`).then(setFull).catch(() => undefined); }, [open, full, d.doc]);
  return (
    <li>
      <button onClick={onToggle} className={cx("flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-canvas", open && "bg-canvas")}>
        <Icon name={d.generated ? "rule" : "menu_book"} size={18} className="shrink-0 text-primary" />
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium">{d.title}</span>
          <span className="block truncate text-caption text-muted">{d.sections.length} sections · {d.sections.slice(0, 3).map((s) => s.heading).join(", ")}{d.sections.length > 3 ? "…" : ""}</span>
        </span>
        <Icon name={open ? "expand_less" : "expand_more"} size={18} className="text-faint" />
      </button>
      {open && (
        <div className="space-y-3 px-4 pb-4 pl-11 animate-rise">
          {!full && <Skeleton className="h-16" />}
          {full?.sections.map((s) => (
            <div key={s.id}>
              <h3 className="text-body font-semibold">{s.heading}</h3>
              <p className="mt-0.5 text-body text-ink-2">{s.text}</p>
            </div>
          ))}
          <p className="flex items-start gap-1 text-caption text-muted"><Icon name="format_quote" size={14} className="mt-px" />{d.sources}</p>
        </div>
      )}
    </li>
  );
}
