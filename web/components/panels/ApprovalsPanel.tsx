"use client";
import { useState } from "react";
import { post } from "@/lib/api";
import type { Approval, Patient } from "@/lib/types";
import { useApi } from "@/lib/useApi";
import { Card, Empty, ErrorNote, TierBadge } from "../ui";

// The core HEAL interaction: an AI suggestion (T2) that only a human can turn into action.
export function ApprovalsPanel({ role, onChange }: { role: string; onChange?: () => void }) {
  const { data, error, reload } = useApi<Approval[]>(`/api/approvals?status=pending&role=${role}`);
  const { data: patients } = useApi<Patient[]>("/api/patients");
  const [busy, setBusy] = useState<number | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const name = (id: number | null) => patients?.find((p) => p.id === id)?.full_name ?? `Patient ${id}`;

  async function decide(a: Approval, decision: "approve" | "reject") {
    setBusy(a.id);
    setActionError(null);
    try {
      await post(`/api/approvals/${a.id}/${decision}`, { decided_by: "Demo user", role });
      await reload();
      onChange?.();
    } catch (e) {
      setActionError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <Card title="Approvals waiting for you" action={<TierBadge tier="T2" />}>
      {error && <ErrorNote error={error} />}
      {actionError && <ErrorNote error={actionError} />}
      {data?.length === 0 && <Empty>Nothing waiting for you.</Empty>}
      <ul className="space-y-3">
        {data?.map((a) => {
          const p = a.payload;
          const blocked = Boolean(p.contraindicated);
          return (
            <li key={a.id} className={`rounded-md border-l-4 bg-suggest-bg p-3 ${blocked ? "border-critical" : "border-suggest"}`}>
              <div className="flex items-center justify-between text-xs text-muted">
                <span>Suggested by {a.requested_by_agent}</span>
                <span>{name(a.patient_id)}</span>
              </div>
              <p className="mt-1 font-semibold">
                {a.action === "medication_order"
                  ? blocked ? `${p.drug}: blocked` : `${p.drug} ${p.dose} ${p.unit} ${p.route} ${p.frequency}`
                  : `${a.action.replace("_", " ")}: ${p.study ?? ""}`}
              </p>
              {p.warnings?.length > 0 && <p className="mt-1 text-sm text-critical">{p.warnings.join(" ")}</p>}
              {p.steps && (
                <details className="mt-2 text-sm">
                  <summary className="cursor-pointer text-muted">How this was calculated</summary>
                  <ol className="mt-1 list-decimal pl-5">{p.steps.map((s: string) => <li key={s}>{s}</li>)}</ol>
                </details>
              )}
              {a.rationale && <p className="mt-2 text-sm italic text-muted">{a.rationale}</p>}
              <div className="mt-3 flex gap-2">
                <button
                  disabled={busy === a.id || blocked}
                  onClick={() => decide(a, "approve")}
                  className="rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-white hover:bg-primary-hover disabled:opacity-40"
                >
                  Approve
                </button>
                <button
                  disabled={busy === a.id}
                  onClick={() => decide(a, "reject")}
                  className="rounded-md px-3 py-1.5 text-sm font-medium text-critical hover:bg-critical-bg"
                >
                  Reject
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
