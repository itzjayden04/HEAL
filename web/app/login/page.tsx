"use client";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Logo } from "@/components/shell/Header";
import { cx, ErrorNote, Icon, IconTile } from "@/components/ui";
import { api, post, TOKEN_KEY, VIEW_AS_KEY } from "@/lib/api";
import { roleColor } from "@/lib/roles";
import type { Me, StaffUser, WorkTypeOption } from "@/lib/types";

const GROUP_ORDER = ["Doctors", "Nursing", "Diagnostics", "Pharmacy and allied health", "Operations", "Administration"];

export default function Login() {
  const router = useRouter();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [choose, setChoose] = useState<{ name: string; options: WorkTypeOption[] } | null>(null);

  useEffect(() => {
    let token: string | null = null;
    try { token = localStorage.getItem(TOKEN_KEY); } catch {}
    if (token) api<Me>("/api/auth/me").then((me) => {
      if (me.work_type) router.replace("/");
      else setChoose({ name: me.display_name, options: me.work_types });
    }).catch(() => {});
  }, [router]);

  async function pick(role: string) {
    setBusy(true); setError(null);
    try { await post("/api/auth/work-type", { work_type: role }); router.replace("/"); }
    catch (x) { setError((x as Error).message); setBusy(false); }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      const r = await api<{ token: string; user: StaffUser; work_type: string | null; work_types: WorkTypeOption[] }>("/api/auth/login", {
        method: "POST", body: JSON.stringify({ username, password }),
      });
      try { localStorage.setItem(TOKEN_KEY, r.token); localStorage.removeItem(VIEW_AS_KEY); } catch {}
      if (r.work_type) { router.replace("/"); return; }
      setChoose({ name: r.user.display_name, options: r.work_types });
      setBusy(false);
    } catch (x) {
      setError((x as Error).message);
      setBusy(false);
    }
  }

  const field = "h-12 w-full bg-transparent px-4 text-[15px] text-ink outline-none placeholder:text-faint";
  if (choose) return <ChooseWorkType name={choose.name} options={choose.options} busy={busy} error={error} onPick={pick}
    onBack={() => { try { localStorage.removeItem(TOKEN_KEY); } catch {} setChoose(null); setPassword(""); }} />;
  return (
    <div className="relative grid min-h-dvh place-items-center overflow-hidden bg-canvas px-4">
      <div aria-hidden className="pointer-events-none absolute -top-40 left-1/2 h-[520px] w-[900px] -translate-x-1/2 rounded-full opacity-60 blur-3xl"
        style={{ background: "radial-gradient(closest-side, color-mix(in srgb, var(--c-primary) 35%, transparent), transparent), radial-gradient(closest-side at 80% 60%, color-mix(in srgb, var(--c-blue) 25%, transparent), transparent)" }} />
      <main className="relative w-full max-w-[380px] animate-rise">
        <div className="mb-8 flex flex-col items-center text-center">
          <span className="grid h-16 w-16 place-items-center rounded-[18px] text-white shadow-float"
            style={{ background: "linear-gradient(150deg, var(--c-mint), var(--c-primary) 55%, var(--c-blue))" }}>
            <Icon name="ecg_heart" size={34} fill />
          </span>
          <h1 className="mt-5 text-[28px] font-bold tracking-[-0.03em]">Sign in to HEAL</h1>
          <p className="mt-1 text-muted">One workspace for every team in the hospital.</p>
        </div>

        <form onSubmit={submit} className="space-y-4">
          <div className="overflow-hidden rounded-card bg-surface shadow-card">
            <label className="flex items-center border-b border-line">
              <span className="sr-only">Username</span>
              <Icon name="person" size={19} className="ml-4 text-faint" />
              <input autoFocus autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)}
                placeholder="Username" className={field} />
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

        <p className="mt-8 flex items-center justify-center gap-1.5 text-[12px] text-faint">
          <Icon name="shield_lock" size={14} /> Accounts are created by your administrator.
        </p>
        <div className="mt-6 flex justify-center opacity-70"><Logo /></div>
      </main>
    </div>
  );
}

function ChooseWorkType({ name, options, busy, error, onPick, onBack }: {
  name: string; options: WorkTypeOption[]; busy: boolean; error: string | null; onPick: (r: string) => void; onBack: () => void;
}) {
  const [q, setQ] = useState("");
  const shown = options.filter((o) => !q || `${o.display_name} ${o.summary ?? ""}`.toLowerCase().includes(q.toLowerCase()));
  const groups = GROUP_ORDER.map((g) => [g, shown.filter((o) => (o.group ?? "Operations") === g)] as const).filter(([, l]) => l.length);
  return (
    <div className="min-h-dvh bg-canvas px-4 py-10">
      <main className="mx-auto w-full max-w-[820px] animate-rise">
        <button onClick={onBack} className="mb-6 flex items-center gap-1 text-[13px] font-semibold text-primary"><Icon name="chevron_left" size={18} /> Not you?</button>
        <h1 className="text-[28px] font-bold tracking-[-0.03em]">Hello, {name.replace(/^Dr\.?\s*/, "").split(" ")[0]}. What are you working as today?</h1>
        <p className="mt-1 text-muted">Your agent, tools and workspace follow the work type you choose. You can switch later from your account menu.</p>
        {options.length > 8 && (
          <label className="mt-5 flex h-11 items-center gap-2 rounded-card bg-surface px-4 shadow-card">
            <Icon name="search" size={18} className="text-faint" />
            <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a work type" className="min-w-0 flex-1 bg-transparent text-[15px] outline-none" />
          </label>
        )}
        {error && <div className="mt-4"><ErrorNote error={error} /></div>}
        <div className="mt-6 space-y-6">
          {groups.map(([g, list]) => (
            <section key={g}>
              <h2 className="mb-2 px-1 text-[12px] font-semibold uppercase tracking-[0.06em] text-muted">{g}</h2>
              <div className="grid gap-2 sm:grid-cols-2">
                {list.map((o) => (
                  <button key={o.role} disabled={busy} onClick={() => onPick(o.role)}
                    className="press flex items-center gap-3 rounded-card bg-surface p-3 text-left shadow-card transition-shadow hover:shadow-float disabled:opacity-50">
                    <IconTile icon={o.icon} color={roleColor(o.color)} size={40} />
                    <span className="min-w-0 flex-1">
                      <span className="block font-semibold">{o.display_name}</span>
                      <span className="block truncate text-[12.5px] text-muted">{o.summary}</span>
                    </span>
                    <Icon name="chevron_right" size={18} className="text-faint" />
                  </button>
                ))}
              </div>
            </section>
          ))}
        </div>
      </main>
    </div>
  );
}
