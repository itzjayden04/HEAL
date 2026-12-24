"use client";
// Cards that Chat shows instead of a paragraph. The card is built by HEAL's own rules and handed over as data
// (PLAN item 6): the language model never writes one, and nothing here is parsed out of prose. When a reply
// carries no card, or one of a kind this version does not know, the chat falls back to its text summary.
import { ago, clock } from "@/lib/format";
import type { Leaf, PrecisionCard } from "@/lib/types";
import { GeneTag } from "../genes";
import { cx, Icon } from "../ui";

export interface ChatCard { type: string; checked_at?: string | null; data: PrecisionCard }

/** The card on a leaf, if the server sent one this version can draw. */
export function cardOf(l: Leaf): ChatCard | null {
  const c = (l as { card?: unknown }).card as ChatCard | undefined;
  if (!c || typeof c !== "object" || c.type !== "precision" || !c.data || typeof c.data !== "object") return null;
  return c;
}

export type Verdict = "blocked" | "caution" | "unchecked" | "clear";

/** What the card says about the medicine that was asked about. "Not checked" is never counted as clear. */
export function cardVerdict(c: ChatCard): Verdict {
  const d = c.data;
  const named = d.drug?.drug?.toLowerCase() ?? "";
  const hit = named ? (d.genes?.actionable ?? []).find((a) => a.drugs.some((x) => named.includes(x.toLowerCase()))) : undefined;
  if (hit) return hit.severity === "block" ? "blocked" : "caution";
  const v = d.drug?.verdict;
  if (v === "block") return "blocked";
  if (v === "warn") return "caution";
  if (!named) return (d.genes?.actionable ?? []).length ? "caution" : (d.genes?.missing ?? []).length ? "unchecked" : "clear";
  if (v === "ok") return "clear";
  return "unchecked"; // "info", anything unknown, or no verdict at all: not checked, not fine
}

const HEAD: Record<Verdict, { icon: string; cls: string; rule: string }> = {
  blocked: { icon: "block", cls: "text-critical", rule: "bg-critical" },
  caution: { icon: "warning", cls: "text-t2", rule: "bg-t2-edge" },
  unchecked: { icon: "help", cls: "text-muted", rule: "bg-line-strong" },
  clear: { icon: "check_circle", cls: "text-ok", rule: "bg-ok" },
};

function headline(c: ChatCard, v: Verdict): string {
  const drug = c.data.drug?.drug;
  if (!drug) return v === "caution" ? "Genes change prescribing for this patient" : v === "unchecked" ? "Genes not checked yet" : "Precision prescribing";
  const name = drug.charAt(0).toUpperCase() + drug.slice(1);
  if (v === "blocked") return `Do not give ${drug}`;
  if (v === "caution") return `Use ${drug} with care`;
  if (v === "unchecked") return `Genes not checked yet for ${drug}`;
  return `${name}: no gene problem`;
}

/** The precision card: the verdict first, then the genes behind it, then the safer options. Nothing is cut short. */
export function PrecisionChatCard({ card }: { card: ChatCard }) {
  const d = card.data;
  const v = cardVerdict(card);
  const h = HEAD[v];
  const named = d.drug?.drug?.toLowerCase() ?? "";
  const safer = [...new Set((d.genes?.actionable ?? []).flatMap((a) => a.alternatives))]
    .concat((d.options ?? []).filter((o) => o.gene_verdict === "ok" && o.drug.toLowerCase() !== named).map((o) => o.drug))
    .filter((x, i, xs) => xs.indexOf(x) === i);

  return (
    <div className="mt-2 overflow-hidden rounded-xl border border-line bg-surface">
      <div className="flex items-stretch">
        <span aria-hidden className={cx("w-[3px] shrink-0", h.rule)} />
        <div className="min-w-0 flex-1 px-2.5 py-2">
          <p className={cx("flex items-start gap-1.5 text-body font-semibold", h.cls)}>
            <Icon name={h.icon} size={15} className="mt-px shrink-0" />
            <span className="min-w-0">{headline(card, v)}</span>
          </p>
          {v === "blocked" && <p className="mt-0.5 text-caption font-semibold text-critical">Unsafe medicine blocked.</p>}
          {d.summary && <p className="mt-1 text-caption text-ink-2">{d.summary}</p>}

          {((d.genes?.actionable ?? []).length > 0 || (d.genes?.missing ?? []).length > 0) && (
            <div className="mt-1.5 flex flex-wrap gap-1">
              {(d.genes?.actionable ?? []).map((g) => (
                <GeneTag key={g.gene} label={g.gene} tone={g.severity === "block" ? "block" : "warn"} diplotype={false}
                  note={`${g.severity === "block" ? "Avoid" : "Care with"} ${g.drugs.join(", ")}`} />
              ))}
              {(d.genes?.missing ?? []).map((g) => <GeneTag key={g} label={g} tone="none" call="Not checked yet" diplotype={false} />)}
            </div>
          )}

          {safer.length > 0 && (
            <p className="mt-1.5 text-caption text-ink-2">
              <span className="font-semibold">Safer options: </span>
              <span className="capitalize">{safer.join(", ")}</span>
            </p>
          )}

          <p className="mt-1.5 text-caption text-muted">
            Checked against genes, kidneys and allergies{card.checked_at ? ` at ${clock(card.checked_at)}, ${ago(card.checked_at)}` : ""}.
            {" "}A person decides and signs.
          </p>
        </div>
      </div>
    </div>
  );
}

/** Draw whichever card the leaf carries. Returns null when there is none to draw. */
export function LeafCardBlock({ card }: { card: ChatCard }) {
  if (card.type === "precision") return <PrecisionChatCard card={card} />;
  return null;
}
