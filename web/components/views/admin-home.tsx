"use client";
// The administrator's first page: the hospital as pictures. Every dot, bar and line is a count from the record.
import { duration, edWait, ED_TARGET_MIN, minutesSince } from "@/lib/format";
import { ROLE_LABEL } from "@/lib/roles";
import { useHeal } from "@/lib/store";
import type { StaffStats } from "@/lib/types";
import { useApi } from "@/lib/useApi";
import { DotColumns, PinBar, StackBar } from "../charts";
import { describeApproval } from "../clinical";
import { bedParts } from "../floor";
import { GeneImpact, useGeneAlerts } from "../genes";
import { Avatar, Button, Card, cx, Empty, Icon, Info, Skeleton } from "../ui";
import { CountText } from "../motion";
import { Greeting, RoleDoor, ShiftCard } from "./agent";

/** GET /api/hospital/pulse */
export interface Pulse { from: string; to: string; arrivals: number[]; discharges: number[]; agent_days: number[]; suggestions: Record<string, number> }
/** Asked again once a minute, not on every 15-second refresh. */
export function usePulse() {
  const { updatedAt } = useHeal();
  return useApi<Pulse>(`/api/hospital/pulse?t=${Math.floor((updatedAt ?? 0) / 60_000)}`).data;
}

export function DotStat({ label, value, hint, icon, help, tone, onClick, children }: {
  label: string; value: React.ReactNode; hint: React.ReactNode; icon: string; help: string; tone?: "critical"; onClick?: () => void; children: React.ReactNode;
}) {
  return (
    <section className="flex flex-col rounded-card bg-surface p-4 shadow-card animate-rise">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="flex items-center gap-1 text-body font-medium text-muted">{label}<Info text={help} label={`About ${label}`} below /></h2>
          <p className={cx("mt-1 text-display-lg font-bold tracking-[-0.04em] tnum", tone === "critical" && "text-critical")}><CountText value={value} /></p>
        </div>
        {onClick
          ? <button aria-label={`Open ${label}`} onClick={onClick} className="fx-icon grid h-9 w-9 coarse:h-11 coarse:w-11 shrink-0 place-items-center rounded-full bg-primary-soft text-primary"><Icon name="north_east" size={18} /></button>
          : <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-primary-soft text-primary"><Icon name={icon} size={18} /></span>}
      </div>
      <p className="mb-3 text-caption text-muted">{hint}</p>
      <div className="mt-auto">{children}</div>
    </section>
  );
}

function DotStats() {
  const { encounters, beds, patient, go } = useHeal();
  const pulse = usePulse();
  const wards = [...new Set(beds.map((b) => b.ward))];
  const used = beds.filter((b) => b.status === "occupied").length;
  const ROWS = 4;
  const bedCols = wards.flatMap((w) => {
    const list = beds.filter((b) => b.ward === w).sort((a, b) => Number(b.status === "occupied") - Number(a.status === "occupied"));
    const n = list.filter((b) => b.status === "occupied").length;
    return Array.from({ length: Math.ceil(list.length / ROWS) }, (_, i) => {
      const part = list.slice(i * ROWS, i * ROWS + ROWS);
      return { tip: `${w}: ${n} of ${list.length} occupied`, dots: part.length, colors: part.map((b) => (b.status === "occupied" ? "var(--v-a)" : "var(--v-soft)")) };
    });
  });
  const waits = encounters.filter((e) => e.department === "ed" && e.status === "waiting")
    .map((e) => ({ name: patient(e.patient_id)?.full_name ?? "Patient", m: minutesSince(e.arrived_at) })).sort((a, b) => b.m - a.m);
  const mean = waits.length ? Math.round(waits.reduce((s, w) => s + w.m, 0) / waits.length) : null;
  const over = waits.filter((w) => w.m > ED_TARGET_MIN).length;
  const came = pulse?.arrivals.reduce((s, n) => s + n, 0);
  const hour = (i: number) => (pulse ? new Date(+new Date(pulse.from) + i * 3_600_000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false }) : "");
  return (
    <div className="mb-5 grid gap-4 @xl/page:grid-cols-2 @4xl/page:grid-cols-3">
      <DotStat label="Patients in hospital" icon="groups" value={encounters.length} hint={came == null ? "Counting arrivals" : `${came} arrived in the last 24 hours`}
        help="One column is one hour of the last 24. One dot is one arrival." onClick={() => go("patients")}>
        <DotColumns label={`${came ?? 0} arrivals in the last 24 hours`} rows={5} cols={(pulse?.arrivals ?? Array(24).fill(0)).map((n, i) => ({ dots: n, tip: `${hour(i)}: ${n} arrived` }))} />
      </DotStat>
      <DotStat label="Bed occupancy" icon="bed" value={`${Math.round((used / Math.max(1, beds.length)) * 100)}%`} hint={`${used} of ${beds.length} beds in use`}
        help="One dot is one bed, ward by ward. Dark dots are occupied." onClick={() => go("beds")}>
        <DotColumns label={`${used} of ${beds.length} beds occupied`} rows={ROWS} size={11} cols={bedCols} />
      </DotStat>
      <DotStat label="Average wait in emergency" icon="schedule" value={mean == null ? "None" : edWait(mean).text} tone={mean != null && mean > ED_TARGET_MIN ? "critical" : undefined}
        hint={waits.length ? `${waits.length} waiting · ${over} past 4 hours` : "Nobody is waiting"} help="One column is one person waiting. One dot is one hour. Red is past the 4-hour target.">
        <DotColumns label={waits.length ? `${waits.length} waiting, longest ${duration(waits[0].m)}` : "Nobody waiting"} rows={6} size={9}
          cols={(waits.length ? waits : []).concat(Array(Math.max(0, 12 - waits.length)).fill({ name: "", m: 0 })).slice(0, 24).map((w) => ({
            tip: w.name ? `${w.name}: ${edWait(w.m).text}` : "Empty seat", dots: w.name ? Math.max(1, Math.ceil(w.m / 60)) : 0,
            colors: Array.from({ length: 6 }, (_, i) => (i >= 4 ? "var(--c-critical)" : "var(--v-a)")) }))} />
      </DotStat>
    </div>
  );
}

// ---------------------------------------------------------------- the agents
/** One dot for each agent, spread evenly over a ball. A paused agent is hollow. */
export function AgentBall({ on, total, label }: { on: number; total: number; label?: string }) {
  const pts = Array.from({ length: total }, (_, i) => {
    const y = 1 - (2 * (i + 0.5)) / total, r = Math.sqrt(1 - y * y), a = i * 2.39996;
    return { x: Math.cos(a) * r, y, z: Math.sin(a) * r, on: i < on };
  }).sort((a, b) => a.z - b.z);
  return (
    <svg viewBox="-60 -60 120 120" className="h-32 w-32 shrink-0" role="img" aria-label={label ?? `${on} of ${total} agents running`}>
      <circle r={50} fill="var(--v-soft)" opacity={0.35} />
      {[16, 34, 50].map((rx) => <ellipse key={rx} rx={rx} ry={50} fill="none" stroke="var(--v-a)" strokeOpacity={0.22} />)}
      {pts.map((p, i) => <circle key={i} cx={+(p.x * 50).toFixed(1)} cy={+(p.y * 50).toFixed(1)} r={+(2.6 + p.z * 1.5).toFixed(1)} fill={p.on ? "var(--v-a)" : "var(--c-surface)"} stroke="var(--v-a)" strokeWidth={p.on ? 0 : 1} opacity={0.55 + p.z * 0.45} />)}
    </svg>
  );
}

function AgentBand() {
  const { agents, approvals, patient, go } = useHeal();
  const pulse = usePulse();
  const on = agents.filter((a) => a.enabled).length;
  const days = pulse?.agent_days ?? Array(7).fill(0);
  const done = days.reduce((s, n) => s + n, 0), top = Math.max(1, ...days);
  const s = pulse?.suggestions ?? {};
  const signed = s.approved ?? 0, refused = s.rejected ?? 0, waiting = s.pending ?? 0;
  const next = approvals.filter((a) => a.status === "pending" && !a.payload.contraindicated).sort((a, b) => +new Date(a.created_at) - +new Date(b.created_at))[0];
  return (
    <section className="tint tint-fill rounded-card p-5 shadow-card animate-rise">
      <div className="flex flex-wrap items-center gap-x-7 gap-y-5">
        <AgentBall on={on} total={agents.length} />
        <div className="min-w-[9rem] flex-1">
          <h2 className="flex items-center gap-1 text-body font-medium text-muted">Agents running<Info text="One dot on the ball is one agent." label="About the agents" below /></h2>
          <p className={cx("text-display-lg font-bold tracking-[-0.04em] tnum", on < agents.length && "text-t2")}>{on}<span className="text-heading text-muted">/{agents.length}</span></p>
          <Button size="sm" className="mt-2" onClick={() => go("governance")}>Agent governance</Button>
        </div>
        <div className="min-w-[10rem] flex-1">
          <p className="text-body font-medium text-muted">Jobs in 7 days</p>
          <p className="text-display-lg font-bold tracking-[-0.04em] tnum"><CountText value={done} /></p>
          <div role="img" aria-label={`Each day, oldest first: ${days.join(", ")}`} className="mt-1 flex h-9 items-end gap-1">
            {days.map((n, i) => <span key={i} title={`${6 - i ? `${6 - i} days ago` : "Today"}: ${n}`} className="flex-1 rounded-t-[4px]" style={{ height: `${Math.max(6, (n / top) * 100)}%`, background: n ? "var(--v-a)" : "var(--v-hatch)" }} />)}
          </div>
        </div>
        <div className="min-w-[11rem] flex-[1.3]">
          <p className="mb-2 text-body font-medium text-muted">What people decided</p>
          <StackBar height={16} label="Suggestions" parts={[{ label: "Signed", value: signed, color: "var(--v-a)" }, { label: "Rejected", value: refused, color: "var(--v-b)" }, { label: "Waiting", value: waiting, hatch: true }]} />
        </div>
      </div>
      {next && (
        <div className="paper mt-5 flex flex-wrap items-center gap-3 rounded-[14px] bg-surface p-3 shadow-card">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-primary-soft text-primary"><Icon name="auto_awesome" size={19} /></span>
          <span className="min-w-0 flex-1">
            <span className="block text-caption text-muted">Longest waiting suggestion · {duration(minutesSince(next.created_at))}</span>
            <span className="block truncate font-semibold">{describeApproval(next).title}, {patient(next.patient_id)?.full_name ?? "patient"}</span>
          </span>
          <Button size="sm" variant="primary" onClick={() => go("approvals", next.id)}>Review</Button>
        </div>
      )}
    </section>
  );
}

// ---------------------------------------------------------------- alerts
interface Alert { id: string; bg: string; icon: string; title: string; body: string; when?: string; act: string; run: () => void }
/** What needs somebody now, worst first. Solid colour is kept for this one card. */
export function CriticalAlerts() {
  const { approvals, encounters, beds, patient, go } = useHeal();
  const genes = useGeneAlerts();
  const red = "var(--c-red-deep)", amber = "#ffb84d";
  const list: Alert[] = [];
  for (const a of approvals.filter((x) => x.status === "pending" && (x.payload.contraindicated || x.safety?.blocked))) {
    list.push({ id: `a${a.id}`, bg: red, icon: "block", title: "Unsafe medicine blocked", body: `${a.payload.drug} · ${patient(a.patient_id)?.full_name ?? "patient"}`, when: duration(minutesSince(a.created_at)), act: "Review", run: () => go("approvals", a.id) });
  }
  const queue = encounters.filter((e) => e.department === "ed" && !e.triage_level && e.status === "waiting").sort((a, b) => +new Date(a.arrived_at) - +new Date(b.arrived_at));
  if (queue.length) {
    const m = minutesSince(queue[0].arrived_at);
    list.push({ id: "triage", bg: m > ED_TARGET_MIN ? red : amber, icon: "emergency", title: `${queue.length} not triaged`, body: `Longest: ${patient(queue[0].patient_id)?.full_name ?? "patient"}`, when: duration(m), act: "Open patient", run: () => go("patient", queue[0].patient_id) });
  }
  for (const w of new Set(beds.map((b) => b.ward))) {
    const l = beds.filter((b) => b.ward === w);
    if (!l.some((b) => b.status === "free")) list.push({ id: w, bg: amber, icon: "bed", title: `${w} has no free bed`, body: `${l.filter((b) => b.status === "cleaning").length} being cleaned`, act: "Bed board", run: () => go("beds") });
  }
  const here = (genes?.alerts ?? []).filter((g) => encounters.some((e) => e.patient_id === g.patient_id));
  if (here.length) list.push({ id: "genes", bg: amber, icon: "genetics", title: `${here.length} with risky genes`, body: here.map((g) => g.name).join(", "), act: "Open patient", run: () => go("patient", here[0].patient_id) });
  return (
    <Card title="Needs attention" bodyClass="px-3 pb-3 pt-1" className="h-full">
      <ul className="space-y-2">
        {!list.length && (
          <li className="flex items-center gap-3 rounded-[14px] p-3 text-white" style={{ background: "var(--c-green-deep)" }}>
            <Icon name="check_circle" size={22} fill /><span className="font-semibold">Nothing urgent right now</span>
          </li>
        )}
        {list.slice(0, 4).map((x) => (
          <li key={x.id} className={cx("rounded-[14px] p-3", x.bg === red ? "text-white" : "text-[#2b1800]")} style={{ background: x.bg }}>
            <p className="flex items-center gap-2 font-semibold"><Icon name={x.icon} size={19} /><span className="min-w-0 flex-1">{x.title}</span>{x.when && <span className="text-caption font-medium tnum">{x.when}</span>}</p>
            <div className="mt-1.5 flex items-center justify-between gap-2">
              <span className="min-w-0 truncate text-caption">{x.body}</span>
              <button onClick={x.run} className="fx-soft shrink-0 rounded-full bg-white px-3 py-1 coarse:min-h-11 text-caption font-semibold text-[#0f1e2e]">{x.act}</button>
            </div>
          </li>
        ))}
        {list.length > 4 && <li className="px-1 text-caption text-muted">{list.length - 4} more in the bed board and sign-offs</li>}
      </ul>
    </Card>
  );
}

const GROUPS = ["Doctors", "Nursing", "Diagnostics", "Pharmacy and allied health", "Operations"];

export function AdminHome() {
  const { go, beds, user } = useHeal();
  const { data: stats } = useApi<StaffStats>("/api/staff/stats");
  const online = (stats?.users ?? []).filter((u) => u.online);
  const groupOf = new Map(user.work_types.map((w) => [w.role, w.group ?? "Operations"]));
  const cover = GROUPS.map((g) => {
    const all = (stats?.users ?? []).filter((u) => u.active && u.role !== "admin" && (groupOf.get(u.role) ?? "Operations") === g);
    return { g, all: all.length, on: all.filter((u) => u.online).length };
  }).filter((c) => c.all);
  const busiest = Math.max(1, ...online.map((u) => u.actions_24h));
  return (
    <>
      <Greeting primary={<Button variant="primary" icon="manage_accounts" className="h-11 px-6 text-title" onClick={() => go("staff")}>Manage staff</Button>} />
      <DotStats />
      <div className="mb-5 grid gap-5 @4xl/page:grid-golden">
        <AgentBand />
        <CriticalAlerts />
      </div>
      <div className="mb-5 grid gap-5 @xl/page:grid-cols-2 @5xl/page:grid-cols-3">
        <Card title="Staff signed in" help="Signed in within the last 12 hours, out of every active account in that group.">
          {!stats ? <Skeleton className="h-40" /> : <div className="space-y-3.5">{cover.map((c) => <PinBar key={c.g} label={c.g === "Pharmacy and allied health" ? "Pharmacy and allied" : c.g} value={c.on} total={c.all} words={`${c.on} of ${c.all}`} />)}</div>}
        </Card>
        <Card title="Bed capacity" action={<Button size="sm" variant="ghost" onClick={() => go("beds")}>Map</Button>}>
          <StackBar height={44} label={`${beds.length} beds`} parts={bedParts(beds)} />
        </Card>
        <GeneImpact />
      </div>
      <RoleDoor />
      <div className="grid gap-5 @4xl/page:grid-golden">
        <Card title="On shift now" help="Signed in within the last 12 hours. The bar is what they did today, against the busiest person." action={<Button size="sm" variant="ghost" onClick={() => go("staff")}>All staff</Button>}>
          {!stats && <Skeleton className="h-16" />}
          {stats && !online.length && <Empty icon="bedtime" title="No one signed in in the last 12 hours">See the staff page.</Empty>}
          <ul className="space-y-3">
            {[...online].sort((a, b) => b.actions_24h - a.actions_24h).slice(0, 8).map((u) => (
              <li key={u.id} className="flex items-center gap-3">
                <Avatar name={u.display_name} size={34} />
                <div className="min-w-0 flex-1"><PinBar label={u.display_name} value={u.actions_24h} total={busiest} words={`${u.actions_24h} today${ROLE_LABEL[u.online_as ?? u.role] !== u.display_name ? ` · ${ROLE_LABEL[u.online_as ?? u.role]}` : ""}`} /></div>
              </li>
            ))}
          </ul>
        </Card>
        <ShiftCard />
      </div>
    </>
  );
}
