"use client";
import type { Bed } from "@/lib/types";
import { useApi } from "@/lib/useApi";
import { Card, ErrorNote } from "../ui";

const TILE: Record<string, string> = {
  free: "bg-ok-bg border-green-200 text-ok",
  occupied: "bg-slate-100 border-slate-200 text-slate-700",
  cleaning: "bg-blue-50 border-blue-200 text-blue-700",
  blocked: "bg-slate-200 border-slate-300 text-slate-500",
};

export function BedsPanel({ wards, compact = false }: { wards?: string[]; compact?: boolean }) {
  const { data, error } = useApi<Bed[]>("/api/beds");
  const beds = (data ?? []).filter((b) => !wards || wards.includes(b.ward));
  const grouped = beds.reduce<Record<string, Bed[]>>((acc, b) => ((acc[b.ward] ??= []).push(b), acc), {});
  const count = (s: string) => beds.filter((b) => b.status === s).length;

  return (
    <Card title="Bed board">
      {error && <ErrorNote error={error} />}
      <div className="mb-4 grid grid-cols-4 gap-2 text-center text-sm">
        {["free", "occupied", "cleaning", "blocked"].map((s) => (
          <div key={s} className={`rounded-md border p-2 ${TILE[s]}`}>
            <div className="text-lg font-semibold">{count(s)}</div>
            <div className="capitalize">{s}</div>
          </div>
        ))}
      </div>
      {!compact &&
        Object.entries(grouped).map(([ward, list]) => (
          <div key={ward} className="mb-3">
            <h3 className="mb-1 text-xs font-semibold uppercase text-muted">{ward}</h3>
            <div className="grid grid-cols-6 gap-1.5 lg:grid-cols-12">
              {list.map((b) => (
                <div key={b.id} title={`${b.label}: ${b.status}`} className={`rounded border px-1 py-1.5 text-center text-[11px] ${TILE[b.status]}`}>
                  {b.label}
                </div>
              ))}
            </div>
          </div>
        ))}
    </Card>
  );
}
