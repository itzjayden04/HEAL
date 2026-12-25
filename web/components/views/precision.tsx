"use client";
import { useEffect, useState } from "react";
import { ago } from "@/lib/format";
import { useHeal } from "@/lib/store";
import { useApi } from "@/lib/useApi";
import type { PrecisionCard, PrecisionOption, TimelineItem } from "@/lib/types";
import { GeneTag } from "../genes";
import { SkeletonTimeline } from "../skeleton";
import { Button, Card, cx, ErrorNote, Icon, Info, Skeleton } from "../ui";

const TONE_CLS: Record<string, string> = {
  ok: "border-ok-line bg-ok-bg text-ok", info: "border-t1-line bg-t1-bg text-t1",
  warn: "border-t2-line bg-t2-bg text-t2", critical: "border-critical-line bg-critical-bg text-critical",
};
/** One row per verdict, so the word, the colour and the rule mark can never drift apart. */
const VERDICT: Record<string, { text: string; rule: string }> = {
  block: { text: "text-critical", rule: "bg-critical" },
  warn: { text: "text-t2", rule: "bg-t2-edge" },
  info: { text: "text-muted", rule: "bg-line-strong" },
  ok: { text: "text-ok", rule: "bg-ok" },
};
const DOT: Record<string, string> = { ok: "bg-ok", info: "bg-t1", warn: "bg-t2-edge", critical: "bg-critical" };

/** A caution stays on the card. Only a note that changes nothing goes behind (i). */
const flagged = (tone: string) => tone === "warn" || tone === "critical";

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const pct = (n: number) => `${n}%`;
/** A list in words, so "a, b" never has to be read as a sum. */
const andList = (xs: string[], join = "and") =>
  xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} ${join} ${xs[xs.length - 1]}`;

/** The one sentence the prescriber came for, built only from the server's own numbers: of the options every
 *  check clears, the ones with the fewest serious events, named against whatever the checks block. Serious events
 *  decide it, because that is the only column where the options actually differ; nothing is decided here that the
 *  server did not already send. Ties are listed, never broken: picking one of two equal options would invent a
 *  preference the evidence does not have. */
function recommend(c: PrecisionCard): { pick: string; instead: string | null; detail: string } | null {
  const usable = c.options.filter((o) => o.n > 0 && o.serious != null);
  const clear = usable.filter((o) => o.verdict === "ok");
  if (!clear.length) return null;
  const low = Math.min(...clear.map((o) => o.serious as number));
  const leaders = clear.filter((o) => o.serious === low);
  const avoid = c.options.filter((o) => o.verdict === "block");
  const n = leaders.reduce((s, o) => s + o.n, 0);
  const split = leaders.length > 1 ? ` (${leaders.map((o) => `${o.drug} ${o.n}`).join(", ")})` : "";
  let detail = low === 0
    ? `No serious events in ${n} similar patients${split}.`
    : `Serious events in ${pct(low)} of ${n} similar patients${split}.`;
  // The option the genes block is named with its own rate, so "safer" is a comparison the reader can see.
  const worst = usable.filter((o) => (o.serious as number) > low).sort((a, b) => (b.serious as number) - (a.serious as number))[0];
  if (worst) detail += ` ${cap(worst.drug)}: ${pct(worst.serious as number)} of ${worst.n}.`;
  return {
    pick: cap(andList(leaders.map((o) => o.drug), "or")),
    instead: avoid.length ? andList(avoid.map((o) => o.drug), "or") : null,
    detail,
  };
}

function PanelCard({ condition, children }: { condition?: string | null; children: React.ReactNode }) {
  return (
    <Card title="Precision prescribing" icon="genetics"
      subtitle={condition ?? undefined} help="Options for this patient, from genes, risk and similar patients. A prescriber decides.">
      {children}
    </Card>
  );
}

/** Genes, risk and similar patients on one card (api/app/precision.py). Read only: it lays out the options, the prescriber decides. */
export function PrecisionPanel({ patientId }: { patientId: number }) {
  const { go } = useHeal();
  const { data: c, error, reload } = useApi<PrecisionCard>(`/api/patients/${patientId}/precision`);
  const [how, setHow] = useState(false);
  const [guide, setGuide] = useState(false);
  // Nothing cancels the request, so this is not a timeout: it is the panel admitting, in words, that it has been
  // waiting too long. A wait with no end state is read as an answer, and this one blocks medicines.
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    setSlow(false);
    if (c || error) return;
    const t = setTimeout(() => setSlow(true), 12_000);
    return () => clearTimeout(t);
  }, [c, error, patientId]);

  if (error) {
    return (
      <PanelCard>
        <div className="space-y-3">
          <ErrorNote error={error} />
          {/* A panel that failed is not a panel that found nothing. Say so, and point at the check that still runs. */}
          <p className="text-body text-ink-2">
            Nothing on this card has been checked. Prescribe safely, above, still checks every medicine.
          </p>
          <Button icon="refresh" onClick={reload}>Try again</Button>
        </div>
      </PanelCard>
    );
  }

  if (!c) {
    return (
      <PanelCard>
        {/* The wait is drawn as the shape of the answer. A sentence in a card reads as content, and a reader who
            thinks the panel has answered stops waiting for the part that names the medicine to avoid. */}
        <div className="space-y-3" aria-busy="true">
          <span className="sr-only" role="status">Reading genes, risk and patients like this one.</span>
          <Skeleton className="h-6 w-56 rounded-full" />
          <Skeleton className="h-[72px] rounded-[12px]" />
          <div className="space-y-2">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-10 rounded-[10px]" />)}</div>
          {slow && (
            <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-caption text-ink-2" role="status">
              <Icon name="schedule" size={15} className="text-t2" />
              Still waiting. Nothing checked yet.
              <button onClick={reload} className="font-semibold text-primary hover:underline">Try again</button>
            </p>
          )}
        </div>
      </PanelCard>
    );
  }

  const ev = c.evidence;
  const rec = recommend(c);
  const counted = c.options.filter((o) => o.n > 0);
  const total = ev.n ?? counted.reduce((s, o) => s + o.n, 0);
  const guidance = c.options.filter((o) => o.gene_message);

  return (
    <PanelCard condition={c.condition}>
      <div className="space-y-4 text-body">
        {/* The answer first. Everything below it is the working. */}
        {rec ? (
          <div className="rounded-[12px] border border-line-strong bg-well px-3.5 py-3">
            <p className="text-title font-semibold tracking-[-0.01em]">
              {rec.pick}
              {rec.instead && <span className="font-normal text-ink-2"> instead of <span className="font-semibold text-critical">{rec.instead}</span></span>}
            </p>
            <p className="mt-1 text-body text-ink-2">{rec.detail}</p>
          </div>
        ) : (
          <p className="text-ink-2">
            {/* Nothing cleared every check, so the numbers must not lead: they would rank an option the rules flag. */}
            {c.options.length && !c.options.some((o) => o.verdict === "ok") ? <span className="font-semibold text-ink">No option here is clear for this patient.</span> : !ev.summary.startsWith("No comparison for this complaint yet") ? ev.summary : <>No comparison for this complaint yet. <Info text={ev.summary} label="What can be compared" /></>}
          </p>
        )}

        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 text-muted">Genes</span>
          {c.genes.results.length === 0 && <span className="font-medium text-ink-2">Genes not checked yet</span>}
          {c.genes.results.map((g) => {
            const bad = c.genes.actionable.find((a) => a.gene === g);
            return <GeneTag key={g} label={g} tone={bad ? (bad.severity === "block" ? "block" : "warn") : "ok"} />;
          })}
          {c.genes.missing.map((g) => <GeneTag key={g} label={g} tone="none" call="Not checked yet" />)}
        </div>

        {c.options.length > 0 && (
          <div className="space-y-2">
            <div className="overflow-x-auto">
              {/* Three columns, because three is what decides it. The guideline paragraph that used to live in this
                  table is a disclosure below: a 60-word column cell is a wall nobody reads, on a phone least of all. */}
              <table className="w-full text-left text-body">
                <thead className="text-caption text-muted">
                  <tr><th className="py-1 pr-3 font-medium">Option</th><th className="py-1 pr-3 font-medium">Verdict</th>
                    <th className="py-1 font-medium">Serious event</th></tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {c.options.map((o) => {
                    const v = VERDICT[o.verdict] ?? VERDICT.info;
                    return (
                      <tr key={o.drug}>
                        <td className="py-2 pr-3 font-semibold capitalize">{o.drug}</td>
                        <td className="py-2 pr-3">
                          <span className={cx("flex items-center gap-2 font-medium whitespace-nowrap", v.text)}>
                            <span aria-hidden className={cx("h-3.5 w-[3px] rounded-full", v.rule)} />{o.verdict_label}
                          </span>
                          {o.warnings.length > 0 && <span className="mt-0.5 block max-w-[28ch] text-caption font-normal text-ink-2">{o.warnings.join(" ")}</span>}
                        </td>
                        <td className={cx("py-2", (o.serious ?? 0) >= 5 && "font-semibold text-critical")}>
                          <span className="whitespace-nowrap tnum">
                            {o.serious ?? "–"}% <span className="text-caption text-faint">({o.serious_ci[0]}–{o.serious_ci[1]})</span>
                          </span>
                          {o.events.length > 0 && <span className="mt-0.5 block max-w-[24ch] text-caption font-normal text-ink-2">{o.events.join(", ")}</span>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {/* The denominators sit under the table instead of in it: the reader should never have to add 86, 66
                and 68 to find out what "220 similar patients" was counting. */}
            {counted.length > 0 && (
              <p className="text-caption text-muted">
                {total} similar patients (made-up demo data), 95% range
              </p>
            )}
          </div>
        )}

        {c.risk.length > 0 && (
          <ul className="grid gap-2 sm:grid-cols-2">
            {c.risk.map((r) => (
              <li key={r.name} className={cx("rounded-[12px] border px-3 py-2", TONE_CLS[r.tone])}>
                <span className="flex items-center justify-between gap-1 text-caption font-medium"><span className="opacity-80">{r.name}</span>
                  {r.note && !flagged(r.tone) && <Info text={r.note} label={`About ${r.name}`} align="end" />}</span>
                <span className="block font-semibold tnum">{r.value}</span>
                {r.note && flagged(r.tone) && <span className="block text-caption text-ink-2">{r.note}</span>}
              </li>
            ))}
          </ul>
        )}

        {c.next_calcs.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {c.next_calcs.map((n) => (
              <button key={n.tool} onClick={() => go("agent", n.tool)}
                className="fx-soft inline-flex items-center gap-1.5 rounded-full border border-line bg-well px-3 py-1 text-caption font-semibold hover:border-primary/40">
                <Icon name="calculate" size={15} className="text-primary" />{n.label}
              </button>
            ))}
          </div>
        )}

        {guidance.length > 0 && (
          <Disclosure open={guide} onToggle={() => setGuide(!guide)} label="What the gene guideline says">
            <ul className="space-y-2 text-ink-2">
              {guidance.map((o) => (
                <li key={o.drug}><span className="font-semibold capitalize text-ink">{o.drug}</span> — {o.gene_message}</li>
              ))}
            </ul>
          </Disclosure>
        )}

        <Disclosure open={how} onToggle={() => setHow(!how)} label="Where these numbers come from">
          <div className="space-y-2">
            {counted.length > 0 && (
              <p className="text-ink-2">
                {counted.map((o) => `${o.drug} ${o.n}`).join(", ")} patients.
                {ev.matched_on?.length ? ` Matched on ${ev.matched_on.join(", ")}.` : ""}
              </p>
            )}
            <ol className="space-y-1">
              {ev.trace.map((t, i) => (
                <li key={t.step} className="flex gap-2"><span className="tnum text-faint">{i + 1}.</span>
                  <span><span className="font-mono text-caption">{t.step}</span>{t.by ? ` (${t.by})` : ""}: {t.result}</span></li>
              ))}
            </ol>
            {counted.length > 0 && <Response options={counted} />}
            {ev.caveats && <ul className="list-disc space-y-0.5 pl-5 text-ink-2">{ev.caveats.map((x) => <li key={x}>{x}</li>)}</ul>}
            {ev.basis && <p className="text-faint">Shaped by: {ev.basis}</p>}
          </div>
        </Disclosure>

        {/* What "Read only" meant when it was a bare pill in the corner. */}
        <p className="flex items-center gap-1.5 text-caption text-faint">
          <Icon name="visibility" size={15} className="shrink-0" />
          Read only. A prescriber decides. Not for clinical use.
          <Info text={`${c.advisory} ${c.sources.join(" · ")}`} label="Sources and limits" />
        </p>
      </div>
    </PanelCard>
  );
}

/** The response rates, with the word spelled out. "Did well" led the old table as an undefined euphemism, and the
 *  three values sat within a few points of each other while the column that separates the options was last. */
function Response({ options }: { options: PrecisionOption[] }) {
  return (
    <p className="text-ink-2">
      Worked with no serious reaction: {options.map((o) => `${o.drug} ${o.did_well ?? "–"}%`).join(", ")}.
    </p>
  );
}

function Disclosure({ open, onToggle, label, children }: {
  open: boolean; onToggle: () => void; label: string; children: React.ReactNode;
}) {
  return (
    <div className="rounded-[12px] bg-well px-3 py-2">
      <button onClick={onToggle} aria-expanded={open} className="flex w-full items-center gap-1.5 text-left text-caption font-semibold text-muted hover:text-ink">
        <Icon name={open ? "expand_less" : "expand_more"} size={16} /> {label}
      </button>
      {open && <div className="mt-2 text-caption">{children}</div>}
    </div>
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
    <Card title="Timeline" icon="history" subtitle={data ? `${data.count} event${data.count === 1 ? "" : "s"} across every visit` : undefined} bodyClass="px-4 pb-4">
      {!data && <SkeletonTimeline n={5} />}
      {data && items.length === 0 && <p className="pt-1 text-muted">Nothing recorded yet.</p>}
      <ol className="relative ml-1 space-y-3 border-l border-line pl-4">
        {shown.map((t, i) => (
          <li key={`${t.kind}-${t.ref}-${t.at}-${i}`} className="relative">
            <span className={cx("absolute top-1.5 -left-[20.5px] h-2 w-2 rounded-full ring-2 ring-surface", DOT[t.tone] ?? DOT.info)} />
            <p className="flex items-start gap-1.5 text-body"><Icon name={t.icon} size={15} className="mt-px shrink-0 text-muted" />
              <span className="min-w-0">{t.title}{t.detail && <span className="block text-caption text-muted">{t.detail}</span>}</span></p>
            <p className="pl-[21px] text-caption text-faint">{ago(t.at)}{t.by ? ` · ${t.by}` : ""}</p>
          </li>
        ))}
      </ol>
      {items.length > 10 && (
        <button onClick={() => setAll(!all)} className="mt-3 text-caption font-semibold text-primary hover:underline">
          {all ? "Show fewer" : `Show all ${items.length}`}
        </button>
      )}
    </Card>
  );
}
