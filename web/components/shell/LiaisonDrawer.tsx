"use client";
// The Liaison agent's side panel: live hand-offs between departments and the latest agent activity.
// Free-text chat with Liaison is the next feature; the composer is shown but disabled until then.
import { ago, titleCase } from "@/lib/format";
import { DEPARTMENT_LABEL } from "@/lib/roles";
import { useHeal } from "@/lib/store";
import { useApi } from "@/lib/useApi";
import type { AuditEntry } from "@/lib/types";
import { cx, Dot, Icon, TierBadge } from "../ui";

export function LiaisonDrawer() {
  const { liaisonOpen, setLiaisonOpen, tasks, encounters, patient, approvals, go } = useHeal();
  const { data: audit } = useApi<AuditEntry[]>(`/api/audit?limit=30&t=${approvals.length}-${tasks.length}`);
  if (!liaisonOpen) return null;

  const title = (id: number) => tasks.find((t) => t.id === id)?.title ?? `Task ${id}`;
  const handoffs = tasks.filter((t) => t.status !== "done" && (t.depends_on.length > 0 || t.assigned_agent === "liaison"));
  const agentEvents = (audit ?? []).filter((e) => e.actor_type === "agent" && e.action.startsWith("tool.")).slice(0, 6);

  return (
    <aside className="hidden w-[340px] shrink-0 flex-col border-l border-line bg-surface lg:flex">
      <div className="flex h-14 shrink-0 items-center justify-between border-b border-line px-4">
        <div className="flex items-center gap-2.5">
          <span className="grid h-7 w-7 place-items-center rounded-lg bg-primary-soft text-primary"><Icon name="hub" size={17} /></span>
          <div className="leading-tight">
            <p className="font-semibold">Liaison</p>
            <p className="flex items-center gap-1 text-[11px] text-muted"><Dot className="bg-emerald-500" /> Coordinating hand-offs</p>
          </div>
        </div>
        <button aria-label="Close Liaison" onClick={() => setLiaisonOpen(false)} className="grid h-7 w-7 place-items-center rounded-lg text-muted hover:bg-well hover:text-ink">
          <Icon name="right_panel_close" size={18} />
        </button>
      </div>

      <div className="flex-1 space-y-6 overflow-y-auto p-4 scrollbar-thin">
        <section>
          <h3 className="mb-2 flex items-center justify-between text-label font-semibold uppercase text-faint">
            Hand-offs in flight <span className="tnum">{handoffs.length}</span>
          </h3>
          {handoffs.length === 0 && <p className="text-muted">Nothing waiting between departments.</p>}
          <ul className="space-y-2">
            {handoffs.map((t) => {
              const enc = encounters.find((e) => e.id === t.encounter_id);
              const p = patient(enc?.patient_id);
              const waiting = t.depends_on.map(title);
              return (
                <li key={t.id}>
                  <button onClick={() => (p ? go("patient", p.id) : go("tasks"))} className="w-full rounded-xl border border-line p-3 text-left transition-colors hover:border-line-strong">
                    <div className="flex items-center justify-between gap-2 text-[11px] text-muted">
                      <span>{DEPARTMENT_LABEL[t.department] ?? t.department}{p ? ` · ${p.full_name}` : ""}</span>
                      <TierBadge tier={t.tier} short />
                    </div>
                    <p className="mt-1 font-medium">{t.title}</p>
                    {waiting.length > 0 && (
                      <p className="mt-1.5 flex items-start gap-1.5 text-[12px] text-muted">
                        <Icon name="link" size={14} className="mt-px text-faint" />
                        <span>Waiting on {waiting.join(", ").toLowerCase()}</span>
                      </p>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        </section>

        <section>
          <h3 className="mb-2 text-label font-semibold uppercase text-faint">Agent activity</h3>
          <ol className="relative space-y-3 border-l border-line pl-4">
            {agentEvents.length === 0 && <li className="text-muted">No agent activity yet.</li>}
            {agentEvents.map((e) => (
              <li key={e.id} className="relative">
                <span className={cx("absolute top-1.5 -left-[19.5px] h-2 w-2 rounded-full ring-2 ring-surface", e.tier === "T2" ? "bg-t2-edge" : "bg-t1")} />
                <p className="text-[12.5px]"><span className="font-medium">{titleCase(e.actor)}</span> ran {e.action.replace("tool.", "")}</p>
                <p className="text-[11px] text-faint tnum">{ago(e.ts)}{e.tier === "T2" ? " · sent for approval" : ""}</p>
              </li>
            ))}
          </ol>
        </section>
      </div>

      <div className="border-t border-line p-3">
        <div className="flex items-center gap-2 rounded-xl border border-line bg-canvas px-3 py-2 text-faint">
          <input disabled placeholder="Chat with Liaison arrives next" className="min-w-0 flex-1 bg-transparent text-body outline-none placeholder:text-faint" />
          <Icon name="arrow_upward" size={18} />
        </div>
        <p className="mt-2 px-1 text-[11px] text-faint">Liaison drafts and routes. Clinical decisions always need a human.</p>
      </div>
    </aside>
  );
}
