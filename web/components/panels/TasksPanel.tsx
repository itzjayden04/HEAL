"use client";
import type { Task } from "@/lib/types";
import { useApi } from "@/lib/useApi";
import { Card, Empty, ErrorNote, StatusPill, TierBadge } from "../ui";

export function TasksPanel({ role }: { role?: string }) {
  const { data, error } = useApi<Task[]>(`/api/tasks${role ? `?role=${role}` : ""}`);
  const { data: all } = useApi<Task[]>("/api/tasks");
  const title = (id: number) => all?.find((t) => t.id === id)?.title ?? `Task ${id}`;

  return (
    <Card title={role ? "My tasks" : "Task inbox"}>
      {error && <ErrorNote error={error} />}
      {data?.length === 0 && <Empty>No tasks.</Empty>}
      <ul className="divide-y divide-line">
        {data?.map((t) => (
          <li key={t.id} className="py-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-medium">{t.title}</span>
              <span className="flex gap-1"><TierBadge tier={t.tier} /><StatusPill status={t.status} /></span>
            </div>
            <div className="text-xs text-muted">
              {t.department} · {t.assigned_role ?? t.assigned_agent}
              {t.depends_on.length > 0 && <> · Waiting on: {t.depends_on.map(title).join(", ")}</>}
            </div>
          </li>
        ))}
      </ul>
    </Card>
  );
}
