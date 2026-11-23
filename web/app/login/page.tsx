"use client";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Logo } from "@/components/shell/Header";
import { Avatar, cx, ErrorNote, Icon, Pill, Skeleton } from "@/components/ui";
import { api } from "@/lib/api";
import { PERSONAS } from "@/lib/roles";
import { ROLE_KEY } from "@/lib/store";
import type { ManifestSummary } from "@/lib/types";

const STUBS = new Set(["lab_tech", "surgeon"]);

export default function Login() {
  const router = useRouter();
  const [roles, setRoles] = useState<ManifestSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<ManifestSummary[]>("/api/manifests").then(setRoles).catch((e) => setError(e.message));
  }, []);

  function enter(role: string) {
    try { localStorage.setItem(ROLE_KEY, role); } catch {}
    router.push("/");
  }

  const live = roles?.filter((r) => !STUBS.has(r.role)) ?? [];
  const stubs = roles?.filter((r) => STUBS.has(r.role)) ?? [];

  return (
    <div className="min-h-dvh bg-[radial-gradient(1200px_600px_at_50%_-10%,#ccfbf1_0%,transparent_60%)]">
      <header className="mx-auto flex max-w-5xl items-center justify-between px-6 py-6">
        <Logo />
        <Pill tone="neutral" icon="shield">Demo · synthetic data</Pill>
      </header>

      <main className="mx-auto max-w-5xl px-6 pt-10 pb-20">
        <div className="mx-auto max-w-xl text-center">
          <h1 className="text-[32px] font-semibold leading-tight tracking-[-0.03em]">One layer for the whole hospital.</h1>
          <p className="mt-3 text-[15px] text-muted">
            Every role sees its own workspace. Agents draft and route the paperwork. Anything clinical waits for a human.
          </p>
        </div>

        <h2 className="mt-14 mb-3 text-label font-semibold uppercase text-faint">Sign in as</h2>
        {error && <ErrorNote error={`${error}. Is the API running?`} />}
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {!roles && !error && [0, 1, 2, 3, 4, 5].map((i) => <Skeleton key={i} className="h-[118px] rounded-xl" />)}
          {live.map((r) => <RoleCard key={r.role} r={r} onClick={() => enter(r.role)} />)}
        </div>

        {stubs.length > 0 && (
          <>
            <h2 className="mt-10 mb-3 text-label font-semibold uppercase text-faint">More departments · configured from manifests</h2>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {stubs.map((r) => <RoleCard key={r.role} r={r} stub onClick={() => enter(r.role)} />)}
            </div>
          </>
        )}

        <p className="mt-12 flex items-center justify-center gap-1.5 text-[12px] text-faint">
          <Icon name="lock" size={14} /> No passwords in the demo. Pick a role to see its workspace.
        </p>
      </main>
    </div>
  );
}

function RoleCard({ r, onClick, stub = false }: { r: ManifestSummary; onClick: () => void; stub?: boolean }) {
  const p = PERSONAS[r.role];
  return (
    <button
      onClick={onClick}
      className={cx(
        "group animate-rise rounded-xl border border-line bg-surface p-4 text-left shadow-card transition-all hover:-translate-y-px hover:border-primary-line hover:shadow-float",
        stub && "bg-surface/60",
      )}
    >
      <div className="flex items-start justify-between">
        <span className={cx("grid h-9 w-9 place-items-center rounded-lg", stub ? "bg-well text-muted" : "bg-primary-soft text-primary")}>
          <Icon name={p?.icon ?? "person"} size={20} />
        </span>
        {stub ? <Pill>MVP stub</Pill> : <Icon name="arrow_forward" size={18} className="text-faint transition-transform group-hover:translate-x-0.5 group-hover:text-primary" />}
      </div>
      <p className="mt-3 text-title font-semibold">{r.display_name}</p>
      <p className="mt-0.5 line-clamp-1 text-[12.5px] text-muted">{p?.blurb}</p>
      {p && (
        <div className="mt-3 flex items-center gap-2 border-t border-line pt-3 text-[12px] text-muted">
          <Avatar name={p.name} size={20} /> {p.name}
        </div>
      )}
    </button>
  );
}
