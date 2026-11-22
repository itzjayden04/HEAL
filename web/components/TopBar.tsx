"use client";
import type { ManifestSummary } from "@/lib/types";
import { ROLE_COLOR } from "./ui";

export function TopBar({ roles, role, onRoleChange, pendingApprovals }: {
  roles: ManifestSummary[]; role: string | null; onRoleChange: (r: string) => void; pendingApprovals: number;
}) {
  const current = roles.find((r) => r.role === role);
  return (
    <header className="flex h-16 items-center gap-4 border-b border-line bg-surface px-6">
      <div className="flex items-center gap-2">
        <div className="grid h-8 w-8 place-items-center rounded-lg bg-primary text-sm font-bold text-white">H</div>
        <span className="text-lg font-bold tracking-tight">HEAL</span>
      </div>

      <input
        placeholder="Search patients, MRN, beds..."
        className="ml-4 hidden w-80 rounded-md border border-line bg-canvas px-3 py-1.5 text-sm outline-none focus:border-primary md:block"
      />

      <div className="ml-auto flex items-center gap-4">
        <label className="flex items-center gap-2 text-sm">
          <span className="text-muted">Role</span>
          {current && (
            <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${ROLE_COLOR[current.color] ?? ""}`}>
              {current.department}
            </span>
          )}
          <select
            aria-label="Switch role"
            value={role ?? ""}
            onChange={(e) => onRoleChange(e.target.value)}
            className="rounded-md border border-line bg-surface px-2 py-1.5 text-sm font-medium outline-none focus:border-primary"
          >
            {roles.map((r) => (
              <option key={r.role} value={r.role}>{r.display_name}</option>
            ))}
          </select>
        </label>

        <span className="relative rounded-md border border-line px-3 py-1.5 text-sm" title="Approvals waiting for this role">
          Approvals
          {pendingApprovals > 0 && (
            <span className="ml-2 rounded-full bg-suggest px-1.5 text-xs font-semibold text-white">{pendingApprovals}</span>
          )}
        </span>
        <div className="grid h-8 w-8 place-items-center rounded-full bg-slate-200 text-xs font-semibold">KY</div>
      </div>
    </header>
  );
}
