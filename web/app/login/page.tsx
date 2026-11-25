"use client";
// Sign-in: pick your role first, then your username and password. Staff can only enter their own role;
// an administrator's account can enter any role. Accounts and passwords are set by the administrator.
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { cx, ErrorNote, Icon, IconTile } from "@/components/ui";
import { api, TOKEN_KEY, VIEW_AS_KEY } from "@/lib/api";
import { roleColor } from "@/lib/roles";
import type { Me, StaffUser, WorkTypeOption } from "@/lib/types";

const GROUP_ORDER = ["Administration", "Doctors", "Nursing", "Diagnostics", "Pharmacy and allied health", "Operations"];
const LAST_ROLE = "heal.lastRole";

export default function Login() {
  const router = useRouter();
  const [roles, setRoles] = useState<WorkTypeOption[] | null>(null);
  const [role, setRole] = useState<WorkTypeOption | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    let token: string | null = null;
    try { token = localStorage.getItem(TOKEN_KEY); } catch {}
    if (token) api<Me>("/api/auth/me").then((me) => { if (me.work_type) router.replace("/"); }).catch(() => {});
    api<WorkTypeOption[]>("/api/auth/roles").then(setRoles).catch((e) => setLoadError((e as Error).message));
  }, [router]);

  return (
    <div className="relative min-h-dvh overflow-hidden bg-canvas px-4">
      <div aria-hidden className="pointer-events-none absolute -top-40 left-1/2 h-[520px] w-[900px] -translate-x-1/2 rounded-full opacity-60 blur-3xl"
        style={{ background: "radial-gradient(closest-side, color-mix(in srgb, var(--c-primary) 35%, transparent), transparent), radial-gradient(closest-side at 80% 60%, color-mix(in srgb, var(--c-blue) 25%, transparent), transparent)" }} />
      {role
        ? <Credentials role={role} onBack={() => setRole(null)} onDone={() => router.replace("/")} />
        : <RolePicker roles={roles} error={loadError} onPick={(r) => { setRole(r); try { localStorage.setItem(LAST_ROLE, r.role); } catch {} }} />}
    </div>
  );
}

function Mark() {
  return (
    <span className="grid h-14 w-14 place-items-center rounded-[16px] text-white shadow-float"
      style={{ background: "linear-gradient(150deg, var(--c-mint), var(--c-primary) 55%, var(--c-blue))" }}>
      <Icon name="ecg_heart" size={30} fill />
    </span>
  );
}

function RolePicker({ roles, error, onPick }: { roles: WorkTypeOption[] | null; error: string | null; onPick: (r: WorkTypeOption) => void }) {
  const [q, setQ] = useState("");
  const [last, setLast] = useState<string | null>(null);
  useEffect(() => { try { setLast(localStorage.getItem(LAST_ROLE)); } catch {} }, []);
  const shown = (roles ?? []).filter((o) => !q || `${o.display_name} ${o.summary ?? ""} ${o.role}`.toLowerCase().includes(q.toLowerCase()));
  const groups = GROUP_ORDER.map((g) => [g, shown.filter((o) => (o.group ?? "Operations") === g)] as const).filter(([, l]) => l.length);
  const recent = roles?.find((r) => r.role === last);
  return (
    <main className="relative mx-auto w-full max-w-[880px] py-12 animate-rise">
      <div className="mb-8 flex flex-col items-center text-center">
        <Mark />
        <h1 className="mt-5 text-[28px] font-bold tracking-[-0.03em]">Sign in to HEAL</h1>
        <p className="mt-1 text-muted">First, choose your role. Your workspace and agent follow it.</p>
      </div>
      <div className="mx-auto flex max-w-[520px] flex-col gap-3">
        <label className="flex h-11 items-center gap-2 rounded-card bg-surface px-4 shadow-card">
          <Icon name="search" size={18} className="text-faint" />
          <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find your role, e.g. midwife"
            onKeyDown={(e) => { if (e.key === "Enter" && shown[0]) onPick(shown[0]); }}
            className="min-w-0 flex-1 bg-transparent text-[15px] outline-none placeholder:text-faint" />
        </label>
        {recent && !q && (
          <button onClick={() => onPick(recent)} className="press flex items-center gap-3 rounded-card bg-primary-soft px-3 py-2.5 text-left">
            <IconTile icon={recent.icon} color={roleColor(recent.color)} size={32} />
            <span className="min-w-0 flex-1"><span className="block text-[12px] text-muted">Continue as</span><span className="block font-semibold">{recent.display_name}</span></span>
            <Icon name="arrow_forward" size={18} className="text-primary" />
          </button>
        )}
      </div>
      {error && <div className="mx-auto mt-4 max-w-[520px]"><ErrorNote error={error} /></div>}
      {!roles && !error && <p className="mt-10 text-center text-muted">Loading roles…</p>}
      <div className="mt-8 space-y-6">
        {groups.map(([g, list]) => (
          <section key={g}>
            <h2 className="mb-2 px-1 text-[12px] font-semibold uppercase tracking-[0.06em] text-muted">{g}</h2>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {list.map((o) => (
                <button key={o.role} onClick={() => onPick(o)} title={o.summary ?? undefined}
                  className="press flex items-center gap-2.5 rounded-card bg-surface p-2.5 text-left shadow-card transition-shadow hover:shadow-float">
                  <IconTile icon={o.icon} color={roleColor(o.color)} size={32} />
                  <span className="min-w-0 flex-1 truncate text-[13.5px] font-semibold">{o.display_name}</span>
                </button>
              ))}
            </div>
          </section>
        ))}
        {roles && !groups.length && <p className="text-center text-muted">No role matches “{q}”.</p>}
      </div>
      <p className="mt-10 flex items-center justify-center gap-1.5 text-[12px] text-faint">
        <Icon name="shield_lock" size={14} /> Accounts and passwords are managed by your administrator.
      </p>
    </main>
  );
}

function Credentials({ role, onBack, onDone }: { role: WorkTypeOption; onBack: () => void; onDone: () => void }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const user = useRef<HTMLInputElement>(null);
  useEffect(() => { user.current?.focus(); }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      const r = await api<{ token: string; user: StaffUser; work_type: string | null }>("/api/auth/login", {
        method: "POST", body: JSON.stringify({ username, password, work_type: role.role }),
      });
      try { localStorage.setItem(TOKEN_KEY, r.token); localStorage.removeItem(VIEW_AS_KEY); } catch {}
      onDone();
    } catch (x) {
      setError((x as Error).message);
      setBusy(false);
    }
  }

  const field = "h-12 w-full bg-transparent px-4 text-[15px] text-ink outline-none placeholder:text-faint";
  const color = useMemo(() => roleColor(role.color), [role.color]);
  return (
    <main className="relative mx-auto grid min-h-dvh w-full max-w-[380px] place-items-center py-10">
      <div className="w-full animate-rise">
        <button onClick={onBack} className="mb-6 flex items-center gap-1 text-[13px] font-semibold text-primary">
          <Icon name="chevron_left" size={18} /> Change role
        </button>
        <div className="mb-7 flex flex-col items-center text-center">
          <IconTile icon={role.icon} color={color} size={56} />
          <h1 className="mt-4 text-[26px] font-bold tracking-[-0.03em]">{role.display_name}</h1>
          {role.summary && <p className="mt-1 text-[13.5px] text-muted">{role.summary}</p>}
        </div>
        <form onSubmit={submit} className="space-y-4">
          <div className="overflow-hidden rounded-card bg-surface shadow-card">
            <label className="flex items-center border-b border-line">
              <span className="sr-only">Username</span>
              <Icon name="person" size={19} className="ml-4 text-faint" />
              <input ref={user} autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} placeholder="Username" className={field} />
            </label>
            <label className="flex items-center">
              <span className="sr-only">Password</span>
              <Icon name="lock" size={19} className="ml-4 text-faint" />
              <input type={show ? "text" : "password"} autoComplete="current-password" value={password}
                onChange={(e) => setPassword(e.target.value)} placeholder="Password" className={field} />
              <button type="button" onClick={() => setShow(!show)} aria-label={show ? "Hide password" : "Show password"} className="mr-3 grid h-8 w-8 place-items-center rounded-full text-faint hover:text-ink">
                <Icon name={show ? "visibility_off" : "visibility"} size={18} />
              </button>
            </label>
          </div>
          {error && <ErrorNote error={error} />}
          <button disabled={busy || !username || !password}
            className={cx("press flex h-12 w-full items-center justify-center gap-2 rounded-card bg-primary text-[15px] font-semibold text-on-primary shadow-card transition-opacity disabled:opacity-40")}>
            {busy ? <><Icon name="progress_activity" size={18} className="animate-spin" /> Signing in…</> : "Sign in"}
          </button>
        </form>
        <p className="mt-8 text-center text-[12px] text-faint">Forgot your password? Ask your administrator.</p>
      </div>
    </main>
  );
}
