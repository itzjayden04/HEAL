"use client";
import { useApi } from "@/lib/useApi";
import { Card, ErrorNote } from "../ui";

interface Drug {
  id: number; name: string; drug_class: string; route: string; frequency: string; unit: string;
  dose_per_kg: number | null; fixed_dose: number | null; max_single_dose: number;
  renal_egfr_threshold: number | null; renal_factor: number | null; allergy_group: string | null;
}

export function FormularyPanel() {
  const { data, error } = useApi<Drug[]>("/api/formulary");
  return (
    <Card title="Formulary (demo rules, not for clinical use)">
      {error && <ErrorNote error={error} />}
      <div className="max-h-96 overflow-auto">
        <table className="w-full text-sm">
          <thead className="sticky top-0 bg-surface text-left text-xs text-muted">
            <tr><th className="pb-2">Drug</th><th>Route</th><th>Rule</th><th>Max</th><th>Renal</th></tr>
          </thead>
          <tbody className="divide-y divide-line">
            {data?.map((d) => (
              <tr key={d.id}>
                <td className="py-1.5"><div className="font-medium">{d.name}</div><div className="text-xs text-muted">{d.drug_class}</div></td>
                <td>{d.route}</td>
                <td>{d.fixed_dose != null ? `${d.fixed_dose} ${d.unit}` : `${d.dose_per_kg} ${d.unit}/kg`} {d.frequency}</td>
                <td>{d.max_single_dose} {d.unit}</td>
                <td className="text-xs">
                  {d.renal_egfr_threshold != null
                    ? d.renal_factor === 0 ? `Avoid if eGFR < ${d.renal_egfr_threshold}` : `x${d.renal_factor} if eGFR < ${d.renal_egfr_threshold}`
                    : "None"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
