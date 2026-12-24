"use client";
// A patient at a glance, for the people who treat them: the body, the readings as graphs, the score and the medicines.
import { useState } from "react";
import type { Approval, Encounter, Patient, Task } from "@/lib/types";
import { doseNotGiven, doseWasGiven } from "@/lib/dose";
import { VITAL, type VitalSet } from "@/lib/vitals";
import { BodyStage, newsLook, readsOf, type Organ } from "./body";
import { ScoreBars, VitalGraph } from "./charts";
import { Button, Card, cx, Icon, Info, Pill } from "./ui";

export function Insight({ p, enc, history, orders, tasks, onPrescribe }: {
  p: Patient; enc: Encounter; history: VitalSet[]; orders: Approval[]; tasks: Task[]; onPrescribe: () => void;
}) {
  const [organ, setOrgan] = useState<Organ>("all");
  const reads = readsOf(organ);
  const has = Object.keys(enc.vitals).length > 0;
  return (
    <div className="space-y-4">
      <div className="grid items-stretch gap-4 @4xl/page:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)]">
        <BodyStage p={p} enc={enc} organ={organ} onOrgan={setOrgan}
          title={<><h3 className="text-title font-bold tracking-[-0.01em]">{enc.chief_complaint ?? "Reason not recorded"}</h3><p className="text-caption text-ink-2">Tap an organ to see its readings</p></>}>
          <Button size="sm" variant="primary" icon="prescriptions" onClick={onPrescribe}>Prescribe</Button>
        </BodyStage>
        <div className="grid content-start gap-3 grid-cols-2">
          {VITAL.map((s) => (
            <div key={s.key} className={cx("min-w-0 transition-opacity", s.key === "hr" && "col-span-2", reads.length > 0 && !reads.includes(s.key) && "opacity-45")}>
              <VitalGraph spec={s} vitals={enc.vitals} history={history} big={s.key === "hr"} />
            </div>
          ))}
        </div>
      </div>
      <div className="grid gap-4 @4xl/page:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)]">
        <Score vitals={enc.vitals} has={has} />
        <Medicines orders={orders} tasks={tasks} />
      </div>
    </div>
  );
}

function Score({ vitals, has }: { vitals: Encounter["vitals"]; has: boolean }) {
  const { n, tone, word } = newsLook(vitals);
  return (
    <Card title="Early warning score" info="NEWS" action={<Pill tone={tone}>{word}</Pill>}>
      {n.score == null ? (
        <p className="text-muted">{has ? `Not scored: ${n.missing.join(", ")} missing.` : "No vitals recorded yet, so there is no score."}</p>
      ) : (
        <>
          <p className="mb-3 flex items-baseline gap-2"><span className={cx("text-display-lg font-bold tracking-[-0.04em] tnum", tone === "critical" && "text-critical", tone === "warn" && "text-t2", tone === "ok" && "text-ok")}>{n.score}</span><span className="text-caption text-muted">of 18{n.consciousness ? "" : ", GCS not included"}</span></p>
          <ScoreBars score={n.score} max={18} bands={[{ to: 2, color: "var(--c-green)" }, { to: 4, color: "var(--c-orange)" }, { to: 18, color: "var(--c-red)" }]} />
          <p className="mt-2 flex gap-4 text-caption text-muted">
            {[["Low 0–2", "var(--c-green)"], ["Watch 3–4", "var(--c-orange)"], ["High 5+", "var(--c-red)"]].map(([l, c]) => <span key={l} className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-[3px]" style={{ background: c }} />{l}</span>)}
          </p>
        </>
      )}
    </Card>
  );
}

/** A medicine bottle with the dose on its label. */
function Bottle({ dose, stopped }: { dose: string; stopped: boolean }) {
  return (
    <svg viewBox="0 0 60 84" className="h-[84px] w-[60px] shrink-0" aria-hidden>
      <ellipse cx={30} cy={79} rx={22} ry={4} fill="var(--v-track)" />
      <rect x={9} y={20} width={42} height={58} rx={8} fill={stopped ? "var(--c-critical-line)" : "var(--v-soft)"} />
      <rect x={9} y={20} width={9} height={58} rx={4.5} fill="#fff" opacity={0.45} />
      <rect x={12} y={6} width={36} height={15} rx={4} fill={stopped ? "var(--c-critical)" : "var(--v-a)"} />
      {[19, 26, 33, 40].map((x) => <path key={x} d={`M${x} 9v9`} stroke="#fff" strokeOpacity={0.5} strokeWidth={1.6} />)}
      <rect x={9} y={34} width={42} height={27} fill="#fff" />
      {stopped ? <path d="M21 40l18 15M39 40L21 55" stroke="#ba1f17" strokeWidth={4} strokeLinecap="round" />
        : <text x={30} y={52} textAnchor="middle" fontSize={dose.length > 5 ? 10 : 12.5} fontWeight={700} fill="#0f1e2e">{dose}</text>}
    </svg>
  );
}

function Medicines({ orders, tasks }: { orders: Approval[]; tasks: Task[] }) {
  const meds = orders.filter((a) => a.action === "medication_order" && a.status !== "rejected" && a.status !== "cancelled" && a.status !== "expired");
  return (
    <Card title="Medicines" action={<Info text="Orders on this visit's record. Open Clinical to sign or prescribe." label="About these medicines" below align="end" />}>
      {!meds.length && <p className="text-muted">No medicine orders for this patient.</p>}
      <ul className="space-y-3">
        {meds.map((a) => {
          const p = a.payload, stopped = Boolean(p.contraindicated || a.safety?.blocked);
          const task = tasks.find((t) => t.payload?.approval_id === a.id), given = doseWasGiven(task);
          const step = stopped ? { tone: "critical" as const, word: "Do not give" } : a.status === "pending" ? { tone: "warn" as const, word: "Needs a signature" }
            : given ? { tone: "ok" as const, word: "Given" } : task && doseNotGiven(task) ? { tone: "neutral" as const, word: "Not given" } : p.verified_by ? { tone: "info" as const, word: "Ready to give" } : { tone: "warn" as const, word: "Waiting for pharmacy" };
          return (
            <li key={a.id} className="flex items-center gap-4">
              <Bottle dose={p.dose ? `${p.dose}${p.unit ?? ""}` : "–"} stopped={stopped} />
              <div className="min-w-0">
                <p className="font-semibold">{p.drug}</p>
                <p className="text-body text-ink-2">{[p.dose && !stopped && `${p.dose} ${p.unit ?? "mg"}`, p.route, p.frequency].filter(Boolean).join(" · ")}</p>
                <Pill tone={step.tone} icon={stopped ? "block" : undefined} className="mt-1">{step.word}</Pill>
              </div>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
