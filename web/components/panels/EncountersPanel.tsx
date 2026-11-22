"use client";
import type { Encounter, Patient } from "@/lib/types";
import { useApi } from "@/lib/useApi";
import { Card, Empty, ErrorNote, StatusPill, TriagePill } from "../ui";

function minutesSince(iso: string) {
  return Math.round((Date.now() - new Date(iso).getTime()) / 60000);
}

export function EncountersPanel({ title, department }: { title: string; department?: string }) {
  const { data, error } = useApi<Encounter[]>(`/api/encounters${department ? `?department=${department}` : ""}`);
  const { data: patients } = useApi<Patient[]>("/api/patients");
  const byId = new Map(patients?.map((p) => [p.id, p]));

  return (
    <Card title={title}>
      {error && <ErrorNote error={error} />}
      {data?.length === 0 && <Empty>No patients.</Empty>}
      {data && data.length > 0 && (
        <div className="overflow-x-auto"><table className="w-full text-sm">
          <thead className="text-left text-xs text-muted">
            <tr><th className="pb-2 pr-2">Patient</th><th className="pr-2">Triage</th><th className="pr-2">Complaint</th><th className="pr-2">Waiting</th><th>Status</th></tr>
          </thead>
          <tbody className="divide-y divide-line">
            {data.map((e) => {
              const p = byId.get(e.patient_id);
              const mins = minutesSince(e.arrived_at);
              return (
                <tr key={e.id}>
                  <td className="py-2">
                    <div className="font-medium">{p?.full_name ?? e.patient_id}</div>
                    <div className="text-xs text-muted">{p?.mrn}{p?.allergies.length ? ` · Allergy: ${p.allergies.join(", ")}` : ""}</div>
                  </td>
                  <td><TriagePill level={e.triage_level} /></td>
                  <td className="max-w-48 truncate pr-2" title={e.chief_complaint ?? ""}>{e.chief_complaint}</td>
                  <td className={`whitespace-nowrap pr-2 ${mins > 240 ? "text-critical" : mins > 120 ? "text-suggest" : ""}`}>
                    {mins > 1440 ? `${Math.round(mins / 1440)} d` : `${mins} min`}
                  </td>
                  <td><StatusPill status={e.status} /></td>
                </tr>
              );
            })}
          </tbody>
        </table></div>
      )}
    </Card>
  );
}
