"use client";
import { useState } from "react";
import { ago } from "@/lib/format";
import { useHeal } from "@/lib/store";
import { useApi } from "@/lib/useApi";
import type { PrecisionCard, TimelineItem } from "@/lib/types";
import { GeneTag, type GeneTone } from "../genes";
import { Card, cx, ErrorNote, Icon, TierBadge } from "../ui";

const TONE_CLS: Record<string, string> = {
  ok: "border-ok-line bg-ok-bg text-ok", info: "border-t1-line bg-t1-bg text-t1",
  warn: "border-t2-line bg-t2-bg text-t2", critical: "border-critical-line bg-critical-bg text-critical",
};
const VERDICT: Record<string, { label: string; tone: string }> = {
  block: { label: "Avoid: gene", tone: "critical" }, warn: { label: "Gene caution", tone: "warn" },
  info: { label: "No gene result", tone: "info" }, ok: { label: "No gene problem", tone: "ok" },
};
const VERDICT_TONE: Record<string, GeneTone> = { critical: "block", warn: "warn", ok: "ok", info: "none" };
const VERDICT_TEXT: Record<GeneTone, string> = { block: "text-critical", warn: "text-t2", ok: "text-ok", none: "text-muted" };
const VERDICT_RULE: Record<GeneTone, string> = { block: "bg-critical", warn: "bg-t2-edge", ok: "bg-ok", none: "bg-line-strong" };
const DOT: Record<string, string> = { ok: "bg-ok", info: "bg-t1", warn: "bg-t2-edge", critical: "bg-critical" };


/** Genes, risk and similar patients on one card (api/app/precision.py). Read only: it lays out the options, the prescriber decides. */
export function PrecisionPanel({ patientId }: { patientId: number }) {
  const { go } = useHeal();
  const { data: c, error } = useApi<PrecisionCard>(`/api/patients/${patientId}/precision`);
  const [how, setHow] = useState(false);
  if (error) return <Card title="Precision prescribing" icon="genetics"><ErrorNote error={error} /></Card>;
  if (!c) return <Card title="Precision prescribing" icon="genetics"><p className="text-muted">Reading genes, risk and similar patients…</p></Card>;
  const ev = c.evidence;

  return (
    <Card title="Precision prescribing" icon="genetics" action={<TierBadge tier="T0" short />}
      subtitle={c.condition ? `${c.condition} · genes, risk and patients like this one` : "Genes, risk and patients like this one"}>
      <div className="space-y-4 text-[12.5px]">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 text-muted">Genes</span>
          {c.genes.results.length === 0 && <span className="text-ink-2">none on record</span>}
          {c.genes.results.map((g) => {
            const bad = c.genes.actionable.find((a) => a.gene === g);
            return <GeneTag key={g} label={g} tone={bad ? (bad.severity === "block" ? "block" : "warn") : "ok"} />;
          })}
          {c.genes.missing.map((g) => <GeneTag key={g} label={g} tone="none" call="No result" />)}
        </div>

        {c.options.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[12.5px]">
              <thead className="text-[11px] text-muted">
                <tr><th className="py-1 pr-3 font-medium">Option</th><th className="py-1 pr-3 font-medium">Gene check</th>
                  <th className="py-1 pr-3 font-medium tnum">Similar patients</th><th className="py-1 pr-3 font-medium tnum">Did well</th>
                  <th className="py-1 font-medium tnum">Serious event</th></tr>
              </thead>
              <tbody className="divide-y divide-line">
                {c.options.map((o) => {
                  const v = VERDICT[o.gene_verdict];
                  return (
                    <tr key={o.drug} title={o.gene_message ?? undefined}>
                      <td className="py-2 pr-3 font-semibold capitalize">{o.drug}</td>
                      <td className="py-2 pr-3">
                        <span className={cx("inline-flex items-center gap-2 font-medium whitespace-nowrap", VERDICT_TEXT[VERDICT_TONE[v.tone]])}>
                          <span aria-hidden className={cx("h-3.5 w-[3px] rounded-full", VERDICT_RULE[VERDICT_TONE[v.tone]])} />{v.label}
                        </span>
                      </td>
                      <td className="py-2 pr-3 tnum">{o.n}</td>
                      <td className="py-2 pr-3 tnum">{o.did_well ?? "–"}%</td>
                      <td className={cx("py-2 tnum", (o.serious ?? 0) >= 5 && "font-semibold text-critical")}
                        title={o.events.join(", ") || undefined}>
                        {o.serious ?? "–"}% <span className="text-[11px] text-faint">({o.serious_ci[0]}–{o.serious_ci[1]})</span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        <p className="text-ink-2">{ev.summary}</p>

        {c.risk.length > 0 && (
          <ul className="grid gap-2 sm:grid-cols-2">
            {c.risk.map((r) => (
              <li key={r.name} className={cx("rounded-[12px] border px-3 py-2", TONE_CLS[r.tone])}>
                <span className="block text-[11px] font-medium opacity-80">{r.name}</span>
                <span className="block font-semibold tnum">{r.value}</span>
                <span className="block text-[11.5px] text-ink-2">{r.note}</span>
              </li>
            ))}
          </ul>
        )}

        {c.next_calcs.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {c.next_calcs.map((n) => (
              <button key={n.tool} onClick={() => go("agent", n.tool)}
                className="fx-soft inline-flex items-center gap-1.5 rounded-full border border-line bg-canvas px-3 py-1 text-[12px] font-semibold hover:border-primary/40">
                <Icon name="calculate" size={15} className="text-primary" />{n.label}
              </button>
            ))}
          </div>
        )}

        <div className="rounded-[12px] bg-well px-3 py-2">
          <button onClick={() => setHow(!how)} className="flex w-full items-center gap-1.5 text-left text-[12px] font-semibold text-muted hover:text-ink">
            <Icon name={how ? "expand_less" : "expand_more"} size={16} /> How the evidence agent worked
          </button>
          {how && (
            <div className="mt-2 space-y-2 text-[12px]">
              <ol className="space-y-1">
                {ev.trace.map((t, i) => (
                  <li key={t.step} className="flex gap-2"><span className="tnum text-faint">{i + 1}.</span>
                    <span><span className="font-mono text-[11.5px]">{t.step}</span>{t.by ? ` (${t.by})` : ""}: {t.result}</span></li>
                ))}
              </ol>
              {ev.caveats && <ul className="list-disc space-y-0.5 pl-5 text-ink-2">{ev.caveats.map((x) => <li key={x}>{x}</li>)}</ul>}
              {ev.basis && <p className="text-faint">Shaped by: {ev.basis}</p>}
            </div>
          )}
        </div>

        <p className="text-[11px] text-faint">{c.advisory} {c.sources.join(" · ")}</p>
      </div>
    </Card>
  );
}

/** Everything that happened to this patient in time order, across visits (api/app/timeline.py). */
export function PatientTimeline({ patientId, version }: { patientId: number; version: string }) {
  const { data, error } = useApi<{ count: number; items: TimelineItem[] }>(`/api/patients/${patientId}/timeline?v=${encodeURIComponent(version)}`);
  const [all, setAll] = useState(false);
  if (error) return <Card title="Timeline" icon="history"><ErrorNote error={error} /></Card>;
  const items = data?.items ?? [];
  const shown = all ? items : items.slice(0, 10);
  return (
    <Card title="Timeline" icon="history" subtitle={data ? `${data.count} event${data.count === 1 ? "" : "s"} across every visit` : "Loading…"} bodyClass="px-4 pb-4">
      {data && items.length === 0 && <p className="pt-1 text-muted">Nothing recorded yet.</p>}
      <ol className="relative ml-1 space-y-3 border-l border-line pl-4">
        {shown.map((t, i) => (
          <li key={`${t.kind}-${t.ref}-${t.at}-${i}`} className="relative">
            <span className={cx("absolute top-1.5 -left-[20.5px] h-2 w-2 rounded-full ring-2 ring-surface", DOT[t.tone] ?? DOT.info)} />
            <p className="flex items-start gap-1.5 text-[12.5px]"><Icon name={t.icon} size={15} className="mt-px shrink-0 text-muted" />
              <span className="min-w-0">{t.title}{t.detail && <span className="block truncate text-[11.5px] text-muted">{t.detail}</span>}</span></p>
            <p className="pl-[21px] text-[11px] text-faint">{ago(t.at)}{t.by ? ` · ${t.by}` : ""}</p>
          </li>
        ))}
      </ol>
      {items.length > 10 && (
        <button onClick={() => setAll(!all)} className="mt-3 text-[12px] font-semibold text-primary hover:underline">
          {all ? "Show fewer" : `Show all ${items.length}`}
        </button>
      )}
    </Card>
  );
}
