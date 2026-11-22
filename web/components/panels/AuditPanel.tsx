"use client";
import { useApi } from "@/lib/useApi";
import type { Tier } from "@/lib/types";
import { Card, ErrorNote, TierBadge } from "../ui";

interface Entry { id: number; ts: string; actor: string; actor_type: string; role: string | null; action: string; tier: Tier | null }

export function AuditPanel() {
  const { data, error } = useApi<Entry[]>("/api/audit?limit=100");
  return (
    <Card title="Audit log">
      {error && <ErrorNote error={error} />}
      <table className="w-full text-sm">
        <thead className="text-left text-xs text-muted">
          <tr><th className="pb-2">Time</th><th>Actor</th><th>Action</th><th>Tier</th></tr>
        </thead>
        <tbody className="divide-y divide-line">
          {data?.map((e) => (
            <tr key={e.id}>
              <td className="py-1.5 text-xs text-muted">{new Date(e.ts).toLocaleTimeString()}</td>
              <td>{e.actor_type === "agent" ? "🤖 " : ""}{e.actor}{e.role ? ` (${e.role})` : ""}</td>
              <td className="font-mono text-xs">{e.action}</td>
              <td>{e.tier && <TierBadge tier={e.tier} />}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}
