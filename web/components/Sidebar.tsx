"use client";
import type { Agent, Manifest } from "@/lib/types";
import { TierBadge } from "./ui";

export function Sidebar({ manifest, agents, active, onNavigate }: {
  manifest: Manifest | null; agents: Agent[]; active: string; onNavigate: (id: string) => void;
}) {
  const visible = agents.filter((a) => manifest?.manifest.agents.includes(a.name));
  return (
    <aside className="hidden w-60 shrink-0 flex-col border-r border-line bg-surface md:flex">
      <nav className="p-3">
        <button
          onClick={() => onNavigate("home")}
          className={`mb-1 w-full rounded-md px-3 py-2 text-left text-sm ${active === "home" ? "bg-teal-50 font-medium text-primary" : "hover:bg-canvas"}`}
        >
          Home
        </button>
        {manifest?.manifest.nav.map((n) => (
          <button
            key={n.id}
            onClick={() => onNavigate(n.id)}
            className={`mb-1 w-full rounded-md px-3 py-2 text-left text-sm ${active === n.id ? "bg-teal-50 font-medium text-primary" : "hover:bg-canvas"}`}
          >
            {n.label}
          </button>
        ))}
      </nav>

      <div className="mt-2 border-t border-line p-3">
        <h3 className="px-3 pb-2 text-xs font-semibold uppercase tracking-wide text-muted">Your agents</h3>
        <ul className="space-y-2">
          {visible.map((a) => (
            <li key={a.name} className="rounded-md px-3 py-2 hover:bg-canvas" title={a.description}>
              <div className="flex items-center gap-2 text-sm">
                <span className="h-2 w-2 rounded-full bg-slate-300" />
                {a.display_name}
              </div>
              <div className="mt-1 pl-4"><TierBadge tier={a.max_tier} /></div>
            </li>
          ))}
        </ul>
      </div>
    </aside>
  );
}
