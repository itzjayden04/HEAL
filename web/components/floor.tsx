"use client";
// The hospital as one drawing: every ward on the bed board, every bed in it, and the rooms that serve them. The rooms
// and beds come from the record, so a new ward or bed draws itself. It is a map to find things by, not a floor plan.
import { useMemo, useState } from "react";
import type { Bed } from "@/lib/types";
import { useHeal } from "@/lib/store";
import { cx, Icon } from "./ui";

export const BED_LOOK: Record<string, { label: string; color: string; icon: string }> = {
  occupied: { label: "Occupied", color: "var(--v-a)", icon: "person" },
  reserved: { label: "Held", color: "var(--v-b)", icon: "event_seat" },
  cleaning: { label: "Cleaning", color: "var(--v-c)", icon: "mop" },
  blocked: { label: "Out of service", color: "var(--c-gray-deep)", icon: "block" },
  free: { label: "Free", color: "var(--v-free)", icon: "check_circle" },
};
export const BED_ORDER = ["occupied", "reserved", "cleaning", "blocked", "free"] as const;
export const bedParts = (beds: Bed[]) => BED_ORDER.map((s) => ({ label: BED_LOOK[s].label, value: beds.filter((b) => b.status === s).length,
  color: s === "free" ? "var(--v-track)" : s === "blocked" ? "var(--v-track)" : BED_LOOK[s].color, hatch: s === "blocked" }));

type P3 = [number, number, number];
const U = 20;
const iso = ([x, y, z]: P3): [number, number] => [(x - y) * 0.866 * U, ((x + y) * 0.5 - z) * U];
const pts = (...p: P3[]) => p.map((q) => iso(q).map((n) => n.toFixed(1)).join(",")).join(" ");

/** A box: its top and the two sides that face the reader. */
function Box({ x, y, z = 0, w, d, h, top, left, right }: { x: number; y: number; z?: number; w: number; d: number; h: number; top: string; left: string; right: string }) {
  const t = z + h;
  return (
    <>
      <polygon points={pts([x, y + d, z], [x + w, y + d, z], [x + w, y + d, t], [x, y + d, t])} fill={left} />
      <polygon points={pts([x + w, y, z], [x + w, y + d, z], [x + w, y + d, t], [x + w, y, t])} fill={right} />
      <polygon points={pts([x, y, t], [x + w, y, t], [x + w, y + d, t], [x, y + d, t])} fill={top} />
    </>
  );
}
const shade = (c: string, by: number) => `color-mix(in srgb, ${c}, #0a2a44 ${by}%)`;

interface Room { key: string; name: string; x: number; y: number; w: number; d: number; beds?: Bed[]; people?: number; note?: string; view?: string; icon: string }

const D = 7.6, GAP = 0.9, ROW = 2, WIDE = 14, NARROW = 9.4;
const ORDER = ["Ward 3A", "ICU", "Ward 3B", "Isolation", "ED Cubicles", "ED Resus"];
const WARD_ICON = (w: string) => (w === "ICU" ? "monitor_heart" : w.startsWith("ED") ? "emergency" : w.startsWith("Iso") ? "coronavirus" : "bed");

function useRooms(): Room[] {
  const { beds, tasks, encounters } = useHeal();
  return useMemo(() => {
    const names = [...new Set(beds.map((b) => b.ward))].sort((a, b) => (ORDER.indexOf(a) + 1 || 99) - (ORDER.indexOf(b) + 1 || 99) || a.localeCompare(b));
    const rooms: Room[] = names.map((name, i) => ({
      key: name, name, icon: WARD_ICON(name), beds: beds.filter((b) => b.ward === name),
      x: i % 2 ? WIDE + GAP : 0, y: Math.floor(i / 2) * (D + ROW), w: i % 2 ? NARROW : WIDE, d: D,
    }));
    const y = Math.ceil(names.length / 2) * (D + ROW);
    const waiting = encounters.filter((e) => e.department === "ed" && e.status === "waiting").length;
    const jobs = (d: string) => tasks.filter((t) => t.department === d && t.status !== "done").length;
    rooms.push(
      { key: "waiting", name: "Waiting room", icon: "chair", x: 0, y, w: 9, d: 5.4, people: waiting, note: `${waiting} waiting` },
      { key: "radiology", name: "Radiology", icon: "radiology", x: 9 + GAP, y, w: 6.8, d: 5.4, note: `${jobs("radiology")} open` },
      { key: "pharmacy", name: "Pharmacy", icon: "medication", x: 9 + 6.8 + GAP * 2, y, w: WIDE + NARROW - 9 - 6.8 - GAP, d: 5.4, note: `${jobs("pharmacy")} open` },
    );
    return rooms;
  }, [beds, tasks, encounters]);
}

/** Where each bed stands: two rows, heads to the walls. */
function bedSpots(r: Room) {
  const list = [...(r.beds ?? [])].sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }));
  const per = Math.ceil(list.length / 2), step = (r.w - 0.5) / Math.max(per, 1), bw = Math.min(1.45, step - 0.4);
  return list.map((b, i) => {
    const back = i < per;
    return { b, x: r.x + 0.25 + (i % per) * step + (step - bw) / 2, y: back ? r.y + 0.45 : r.y + r.d - 2.75, w: bw, d: 2.3, back };
  });
}

export function FloorMap({ ward, onWard, bed, onBed, dim, only }: {
  ward: string | null; onWard?: (w: string | null) => void; bed: number | null; onBed: (id: number) => void;
  /** Statuses to fade, for the filter above the map. */ dim?: (b: Bed) => boolean;
  /** Draw this one ward and nothing else. */ only?: string;
}) {
  const { patient } = useHeal();
  const every = useRooms();
  const rooms = only ? every.filter((r) => r.key === only).map((r) => ({ ...r, x: 0, y: 0 })) : every;
  const [zoom, setZoom] = useState(1);
  const maxX = Math.max(...rooms.map((r) => r.x + r.w)), maxY = Math.max(...rooms.map((r) => r.y + r.d));
  const M = 0.7;
  const x0 = iso([0 - M, maxY + M, 0])[0] - 8, x1 = iso([maxX + M, -M, 0])[0] + 8;
  const y0 = iso([-M, -M, 2.2])[1] - (only ? 4 : 26), y1 = iso([maxX + M, maxY + M, -0.9])[1] + 8;
  const W = x1 - x0, H = y1 - y0;
  const pos = (p: P3) => { const [x, y] = iso(p); return { left: `${((x - x0) / W) * 100}%`, top: `${((y - y0) / H) * 100}%` }; };
  const focus = rooms.find((r) => r.key === ward);
  const origin = focus ? pos([focus.x + focus.w / 2, focus.y + focus.d / 2, 0]) : { left: "50%", top: "50%" };
  const wall = "var(--v-wall)", floor = "var(--v-floor)";

  return (
    <div className="relative">
      <div className="overflow-hidden rounded-[14px]">
        <div className="relative transition-transform duration-500 ease-out" style={{ aspectRatio: `${W} / ${H}`, transform: `scale(${zoom})`, transformOrigin: `${origin.left} ${origin.top}` }}>
          <svg viewBox={`${x0} ${y0} ${W} ${H}`} className="absolute inset-0 h-full w-full" aria-hidden>
            {/* the slab the building stands on */}
            <Box x={-M} y={-M} z={-0.7} w={maxX + M * 2} d={maxY + M * 2} h={0.7} top="var(--v-slab)" left={shade("var(--v-slab)", 16)} right={shade("var(--v-slab)", 8)} />
            {rooms.map((r) => (
              <g key={r.key} onClick={onWard && r.beds ? () => onWard(ward === r.key ? null : r.key) : undefined} className={onWard && r.beds ? "cursor-pointer" : undefined}
                opacity={ward && !only && ward !== r.key ? 0.55 : 1} style={{ transition: "opacity .25s" }}>
                <polygon points={pts([r.x, r.y, 0], [r.x + r.w, r.y, 0], [r.x + r.w, r.y + r.d, 0], [r.x, r.y + r.d, 0])} fill={ward === r.key && !only ? "var(--c-primary-soft)" : floor}
                  stroke={ward === r.key && !only ? "var(--c-primary)" : wall} strokeWidth={ward === r.key && !only ? 3 : 1.5} />
                {/* two walls behind, low enough to look over */}
                <Box x={r.x} y={r.y - 0.18} w={r.w} d={0.18} h={1.5} top={wall} left="var(--v-wall-2)" right={wall} />
                <Box x={r.x - 0.18} y={r.y - 0.18} w={0.18} d={r.d + 0.18} h={1.5} top={wall} left={wall} right="var(--v-wall-3)" />
                {r.beds ? bedSpots(r).map((s) => {
                  const look = BED_LOOK[s.b.status] ?? BED_LOOK.blocked, c = look.color, full = s.b.status === "occupied" || s.b.status === "reserved";
                  const head = s.back ? s.y + 0.15 : s.y + s.d - 0.75;
                  return (
                    <g key={s.b.id} onClick={(e) => { e.stopPropagation(); onBed(s.b.id); }} className="cursor-pointer" opacity={dim?.(s.b) ? 0.22 : 1}>
                      <title>{`${s.b.label}: ${look.label}${s.b.patient_id ? `, ${patient(s.b.patient_id)?.full_name ?? ""}` : ""}`}</title>
                      {bed === s.b.id && <ellipse cx={iso([s.x + s.w / 2, s.y + s.d / 2, 0])[0]} cy={iso([s.x + s.w / 2, s.y + s.d / 2, 0])[1]} rx={46} ry={27} fill="none" stroke="var(--c-primary)" strokeWidth={4} className="body-hit" />}
                      <Box x={s.x} y={s.y} w={s.w} d={s.d} h={0.55} top="var(--v-sheet)" left={shade("var(--v-sheet)", 24)} right={shade("var(--v-sheet)", 14)} />
                      <Box x={s.x + 0.06} y={s.back ? s.y + 0.8 : s.y + 0.06} z={0.55} w={s.w - 0.12} d={s.d - 0.86} h={full ? 0.34 : 0.1} top={c} left={shade(c, 26)} right={shade(c, 14)} />
                      <Box x={s.x + 0.22} y={head} z={0.55} w={s.w - 0.44} d={0.55} h={0.16} top="#fff" left="#c8d8e6" right="#dde8f1" />
                      {s.b.status === "occupied" && <circle cx={iso([s.x + s.w / 2, head + 0.28, 0.95])[0]} cy={iso([s.x + s.w / 2, head + 0.28, 0.95])[1]} r={6.4} fill="var(--v-skin)" stroke="#fff" strokeWidth={1} />}
                    </g>
                  );
                }) : <Furniture r={r} />}
              </g>
            ))}
          </svg>
          {!only && rooms.map((r) => {
            const free = r.beds?.filter((b) => b.status === "free").length ?? 0, used = r.beds?.filter((b) => b.status === "occupied").length ?? 0;
            const full = !!r.beds?.length && used / r.beds.length >= 0.9;
            const inner = (
              <>
                <Icon name={r.icon} size={14} className={cx("hidden sm:inline-block", full ? "text-critical" : "text-primary")} />
                <span className="font-semibold">{r.name.startsWith("Ward ") ? <><span className="hidden sm:inline">Ward </span>{r.name.slice(5)}</> : r.name.replace("Cubicles", "bays")}</span>
                <span className={cx("tnum", full ? "font-bold text-critical" : "text-muted")}>{r.beds ? `${used}/${r.beds.length}` : r.note}</span>
              </>
            );
            const cls = cx("paper absolute items-center gap-1 whitespace-nowrap rounded-full bg-surface px-2 py-0.5 text-caption shadow-float", r.beds ? "flex" : "hidden sm:flex");
            const style = { ...pos([r.x + r.w * 0.5, r.y, 1.5]), transform: `translate(-50%, -50%) scale(${1 / zoom})` };
            return r.beds && onWard
              ? <button key={r.key} onClick={() => onWard(ward === r.key ? null : r.key)} aria-pressed={ward === r.key} title={free ? `${free} free` : "No free bed"} className={cx(cls, "fx-toggle", ward === r.key && "ring-2 ring-primary")} style={style}>{inner}</button>
              : <span key={r.key} className={cls} style={style}>{inner}</span>;
          })}
        </div>
      </div>
      {!only && (
        <div className="absolute right-0 bottom-0 flex flex-col gap-1.5">
          {([["add", "Zoom in", 0.4], ["remove", "Zoom out", -0.4]] as const).map(([icon, label, by]) => (
            <button key={icon} aria-label={label} title={label} disabled={by > 0 ? zoom >= 2.1 : zoom <= 1} onClick={() => setZoom((z) => Math.max(1, Math.min(2.2, +(z + by).toFixed(1))))}
              className="fx-icon paper grid h-9 w-9 coarse:h-11 coarse:w-11 place-items-center rounded-full bg-surface text-ink-2 shadow-card hover:text-primary disabled:opacity-40"><Icon name={icon} size={18} /></button>
          ))}
        </div>
      )}
    </div>
  );
}

function Furniture({ r }: { r: Room }) {
  const box = (k: string | number, x: number, y: number, w: number, d: number, h: number, c: string) => <Box key={k} x={r.x + x} y={r.y + y} w={w} d={d} h={h} top={c} left={shade(c, 24)} right={shade(c, 12)} />;
  if (r.key === "waiting") {
    const n = r.people ?? 0;
    // One chair is taken for each person waiting.
    return <>{Array.from({ length: 10 }, (_, i) => {
      const x = 0.7 + (i % 5) * 1.65, y = i < 5 ? 0.6 : 3, on = i < n, [cx0, cy0] = iso([r.x + x + 0.5, r.y + y + 0.55, 1.15]);
      return <g key={i}>{box(i, x, y, 1.05, 1.05, 0.45, "var(--v-sheet)")}{on && <><ellipse cx={cx0} cy={cy0 + 9} rx={8.5} ry={10} fill="var(--v-a)" /><circle cx={cx0} cy={cy0 - 5} r={6.2} fill="var(--v-skin)" stroke="#fff" /></>}</g>;
    })}</>;
  }
  if (r.key === "radiology") {
    const [a, b] = iso([r.x + 2.6, r.y + 2.5, 1.5]);
    return <>{box("t", 2.2, 1.9, 3.6, 1.2, 0.7, "var(--v-sheet)")}<ellipse cx={a} cy={b} rx={25} ry={32} fill="none" stroke="var(--v-wall-3)" strokeWidth={15} /><ellipse cx={a} cy={b} rx={25} ry={32} fill="none" stroke="var(--v-sheet)" strokeWidth={9} /></>;
  }
  return <>{box("s1", 0.5, 0.3, r.w - 1.2, 0.9, 2, "var(--v-soft)")}{Array.from({ length: 7 }, (_, i) => <Box key={i} x={r.x + 0.8 + i * ((r.w - 1.9) / 7)} y={r.y + 0.35} z={2} w={0.5} d={0.6} h={0.55} top="#fff" left="var(--v-a)" right="var(--v-c)" />)}{box("c", 0.8, 3.4, r.w - 2.4, 0.9, 1, "var(--v-sheet)")}</>;
}
