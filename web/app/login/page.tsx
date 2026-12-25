"use client";
// Sign-in: one sentence on what HEAL protects, then who you are, then your username and password.
// Every account enters only its own role. The administrator signs in as Administrator and opens other roles'
// workspaces from inside the admin workspace. Accounts and passwords are set by the administrator.
//
// Two halves. One shows what HEAL does, as a working picture (components/checkline.tsx); the other is the job:
// pick a role and sign in. Nothing moves on the side you are working on unless you press it.
// What moves here answers a press: the tile you chose grows into the next page. The mark is traced once, on arrival.
// Roles are an inset grouped list, the pattern people already know from Settings on their phone.
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Glide, reduced } from "@/components/motion";
import { cx, ErrorNote, Icon, IconTile } from "@/components/ui";
import { api, TOKEN_KEY, VIEW_AS_KEY } from "@/lib/api";
import { greeting } from "@/lib/format";
import { roleColor } from "@/lib/roles";
import { applyTheme, readTheme, type ThemePref } from "@/lib/theme";
import { toast } from "@/lib/toast";
import type { Me, StaffUser, WorkTypeOption } from "@/lib/types";

const GROUP_ORDER = ["Administration", "Doctors", "Nursing", "Diagnostics", "Pharmacy and allied health", "Operations"];
const GROUP_ICON: Record<string, string> = {
  Administration: "admin_panel_settings", Doctors: "stethoscope", Nursing: "vaccines", Diagnostics: "biotech",
  "Pharmacy and allied health": "medication", Operations: "apartment",
};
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
    try {
      const bye = sessionStorage.getItem("heal.bye");
      if (bye) { sessionStorage.removeItem("heal.bye"); toast(`Signed out. See you soon, ${bye.split(" ")[0]}`, "info", { icon: "waving_hand" }); }
    } catch {}
  }, [router]);

  function pick(r: WorkTypeOption) {
    try { localStorage.setItem(LAST_ROLE, r.role); } catch {}
    setRole(r);
  }

  return (
    <div className="min-h-dvh bg-canvas lg:grid lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
      <Welcome signingIn={!!role} />
      <div className="page-wash px-4 pb-6 lg:grid lg:content-center">
        <div className="lg:absolute lg:top-0 lg:right-6"><ThemeSwitch /></div>
        {role
          ? <Credentials key={role.role} role={role} onBack={() => setRole(null)} onDone={() => router.replace("/")} />
          : <RolePicker roles={roles} error={loadError} onPick={pick} />}
      </div>
    </div>
  );
}

const Checkline = dynamic(() => import("@/components/checkline"), { ssr: false, loading: () => <div className="aspect-[680/520]" /> });

/** What HEAL is, in one sentence and one picture. On a phone it steps aside once a role is chosen. */
function Welcome({ signingIn }: { signingIn: boolean }) {
  const H = signingIn ? "p" : "h1";
  return (
    <section className={cx("tint frame-fill px-5 pt-5 pb-5 lg:sticky lg:top-0 lg:flex lg:h-dvh lg:flex-col lg:px-12 lg:py-8", signingIn && "max-lg:hidden")}>
      <div className="flex items-center gap-2.5"><Mark size={36} /><span className="text-heading font-bold tracking-[-0.02em]">HEAL</span></div>
      <H className="mt-5 max-w-[15ch] text-[30px] leading-[1.08] font-bold tracking-[-0.03em] lg:mt-8 lg:text-[clamp(36px,3.7vw,56px)]">Unsafe medicines, stopped before anyone signs.</H>
      <p className="mt-3 max-w-[60ch] text-title text-muted">Checked against genes, kidneys and allergies. A person decides.</p>
      <div className="mx-auto mt-1 w-full max-w-[330px] lg:my-auto lg:max-w-[min(660px,68dvh)]"><Checkline /></div>
    </section>
  );
}

/** Light, dark or follow the device. Saved in this browser, so the workspace opens the same way after sign-in. */
function ThemeSwitch() {
  const [pref, setPref] = useState<ThemePref>("light");
  useEffect(() => setPref(readTheme()), []);
  const opts: [ThemePref, string][] = [["light", "Light"], ["dark", "Dark"], ["system", "Auto"]];
  return (
    <div role="radiogroup" aria-label="Appearance" className="mx-auto flex max-w-[420px] justify-end pt-4 lg:pt-6">
      <div data-glide className="isolate flex gap-0.5 rounded-[9px] bg-line p-0.5">
        {opts.map(([k, label]) => (
          <button key={k} role="radio" aria-checked={pref === k} onClick={() => { setPref(k); applyTheme(k); }}
            className={cx("relative h-7 rounded-[7px] px-3 text-body font-medium transition-colors",
              pref === k ? "text-ink" : "text-muted hover:text-ink")}>
            {pref === k && <Glide className="inset-0 rounded-[7px] bg-surface shadow-card" />}
            {label}
          </button>
        ))}
      </div>
    </div>
  );
}

function Mark({ size = 44 }: { size?: number }) {
  return (
    <span className="grid place-items-center rounded-[11px] bg-primary text-on-primary" style={{ width: size, height: size }}>
      <span className="mark-draw grid"><Icon name="ecg_heart" size={size * 0.56} fill /></span>
    </span>
  );
}

// The tile that was pressed in the list: the sign-in page's own tile grows out of it.
let tileFrom: DOMRect | null = null;

/** An inset grouped list, as on iOS: one surface, rows divided by a hairline that starts where the text starts. */
function RoleList({ list, onPick }: { list: WorkTypeOption[]; onPick: (r: WorkTypeOption) => void }) {
  return (
    <ul className="overflow-hidden rounded-[16px] bg-surface shadow-card">
      {list.map((o, i) => (
        <li key={o.role}>
          <button onClick={(e) => { tileFrom = e.currentTarget.querySelector("[data-tile]")?.getBoundingClientRect() ?? null; onPick(o); }} className="group flex w-full items-center gap-3 pl-3.5 text-left transition-colors hover:bg-well">
            <span data-tile className="shrink-0"><IconTile icon={o.icon} color={roleColor(o.color)} size={29} /></span>
            <span className={cx("flex min-w-0 flex-1 items-center gap-3 py-2.5 pr-3.5", i > 0 && "border-t border-line")}>
              <span className="min-w-0 flex-1">
                <span className="block text-title">{o.display_name}</span>
                {o.summary && <span className="block text-body text-muted">{o.summary}</span>}
              </span>
              <Icon name="chevron_right" size={18} className="shrink-0 text-faint transition-transform duration-200 group-hover:translate-x-0.5" />
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** A section header in the iOS idiom: small, grey, outside the group it names. */
function GroupLabel({ children }: { children: React.ReactNode }) {
  return <h2 className="mt-6 mb-1.5 px-3.5 text-body font-medium uppercase tracking-[0.05em] text-muted">{children}</h2>;
}

// The demo story in four roles: a doctor checks a medicine, a nurse triages, the pharmacist verifies, the
// administrator sees the trail. Every other role is one search away.
const DEMO_ROLES = ["ed_physician", "pharmacist", "ed_nurse", "admin"];

function RolePicker({ roles, error, onPick }: { roles: WorkTypeOption[] | null; error: string | null; onPick: (r: WorkTypeOption) => void }) {
  const [q, setQ] = useState("");
  const [browse, setBrowse] = useState(false);
  const [last, setLast] = useState<string | null>(null);
  // The page is rendered ahead of time, so the hour on the server is not the reader's hour. Start with a
  // greeting that fits any time of day and set the real one in the browser: the two then always match.
  const [hello, setHello] = useState("Welcome");
  useEffect(() => { try { setLast(localStorage.getItem(LAST_ROLE)); } catch {} }, []);
  useEffect(() => setHello(greeting()), []);
  const matches = (roles ?? []).filter((o) => !q || `${o.display_name} ${o.summary ?? ""} ${o.role}`.toLowerCase().includes(q.toLowerCase()));
  const groups = GROUP_ORDER.map((g) => [g, matches.filter((o) => (o.group ?? "Operations") === g)] as const).filter(([, l]) => l.length);
  const recent = roles?.find((r) => r.role === last);
  const demo = DEMO_ROLES.map((k) => roles?.find((r) => r.role === k)).filter((r): r is WorkTypeOption => !!r && r.role !== recent?.role);
  const listing = browse || !!q;

  return (
    <main className="mx-auto w-full max-w-[420px] pb-8 max-lg:pt-5">
      <h2 className="px-3.5 text-display font-bold tracking-[-0.03em]">{hello}</h2>
      <p className="mt-1 px-3.5 text-title text-muted">Choose your role to sign in.</p>

      {recent && (
        <>
          <GroupLabel>Last used</GroupLabel>
          <RoleList list={[recent]} onPick={onPick} />
        </>
      )}

      {!roles && !error && (
        <div className="skeleton mt-6 h-[196px] rounded-[12px]" />
      )}

      {roles && !listing && demo.length > 0 && (
        <>
          <GroupLabel>Roles</GroupLabel>
          <RoleList list={demo} onPick={onPick} />
        </>
      )}

      {roles && (
        <div className="focus-ring-inset mt-5 flex h-11 items-center gap-2 rounded-[12px] bg-surface/70 px-3.5">
          <Icon name="search" size={18} className="shrink-0 text-faint" />
          <input value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search roles" placeholder={`Search all ${roles.length} roles`}
            className="min-w-0 flex-1 bg-transparent text-title outline-none placeholder:text-faint" />
          {q && (
            <button onClick={() => setQ("")} aria-label="Clear the search" className="shrink-0 text-faint hover:text-ink">
              <Icon name="cancel" size={17} fill />
            </button>
          )}
        </div>
      )}

      {roles && !q && (
        <button onClick={() => setBrowse(!browse)} className="mt-3 px-3.5 text-body font-medium text-primary">
          {browse ? "Hide the full list" : `Browse all ${roles.length} roles`}
        </button>
      )}

      {error && <div className="mt-4"><ErrorNote error={error} /></div>}

      {listing && roles && (
        groups.length
          ? groups.map(([g, list]) => (
            <section key={g}>
              <GroupLabel>{g}</GroupLabel>
              <RoleList list={list} onPick={onPick} />
            </section>
          ))
          : (
            <div className="mt-8 text-center">
              <p className="text-title font-medium">No role matches “{q}”</p>
              <button onClick={() => setQ("")} className="mt-2 text-body font-medium text-primary">Show all roles</button>
            </div>
          )
      )}

      <p className="mt-8 px-3.5 text-body text-faint">Forgot your password? Ask your administrator.</p>
    </main>
  );
}

function Credentials({ role, onBack, onDone }: { role: WorkTypeOption; onBack: () => void; onDone: () => void }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [caps, setCaps] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const user = useRef<HTMLInputElement>(null);
  const tile = useRef<HTMLSpanElement>(null);
  useEffect(() => { user.current?.focus(); }, []);
  useLayoutEffect(() => {
    const a = tileFrom, el = tile.current;
    tileFrom = null;
    if (!a || !el || reduced()) return;
    const b = el.getBoundingClientRect();
    el.animate([
      { transform: `translate(${a.left - b.left}px, ${a.top - b.top}px) scale(${a.width / b.width})` },
      { transform: "none" },
    ], { duration: 380, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" });
  }, []);
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape" && !busy) onBack(); };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [busy, onBack]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      const r = await api<{ token: string; user: StaffUser; work_type: string | null }>("/api/auth/login", {
        method: "POST", body: JSON.stringify({ username, password, work_type: role.role }),
      });
      try { localStorage.setItem(TOKEN_KEY, r.token); localStorage.removeItem(VIEW_AS_KEY); } catch {}
      const first = r.user.display_name.replace(/^Dr\.?\s*/, "").split(" ")[0];
      setDone(first);
      toast(`Welcome, ${first}`, "ok", { icon: "waving_hand", detail: `Opening your ${role.display_name} workspace` });
      setTimeout(onDone, 750);
    } catch (x) {
      setError((x as Error).message);
      setBusy(false);
    }
  }

  const field = "h-12 w-full bg-transparent px-3.5 text-title text-ink outline-none placeholder:text-faint";
  const color = useMemo(() => roleColor(role.color), [role.color]);
  const capsCheck = (e: React.KeyboardEvent) => setCaps(e.getModifierState?.("CapsLock") ?? false);
  return (
    <main className="mx-auto w-full max-w-[420px] pb-16">
      <button onClick={onBack} className="-ml-1 mt-4 flex items-center gap-0.5 py-2 text-title text-primary">
        <Icon name="chevron_left" size={20} /> Roles
      </button>

      <div className="mt-6 flex flex-col items-center text-center">
        <span ref={tile} className="relative z-10 origin-top-left"><IconTile icon={role.icon} color={color} size={56} /></span>
        <h1 className="mt-4 text-display font-bold tracking-[-0.03em]">{role.display_name}</h1>
        {role.summary && <p className="mt-1 text-body text-muted">{role.summary}</p>}
      </div>

      <form onSubmit={submit} className="mt-8">
        <div className="rounded-[12px] bg-surface">
          {/* Each row carries the box's own radius, so its focus ring curves with the box. */}
          <label className="focus-ring-inset flex items-center overflow-hidden rounded-[12px]">
            <span className="sr-only">Username</span>
            <input ref={user} autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} placeholder="Username" className={field} />
          </label>
          <div className="h-px bg-line" />
          <div className="focus-ring-inset flex items-center overflow-hidden rounded-[12px]">
            <label className="flex min-w-0 flex-1 items-center">
              <span className="sr-only">Password</span>
              <input type={show ? "text" : "password"} autoComplete="current-password" value={password} onKeyUp={capsCheck} onKeyDown={capsCheck}
                onChange={(e) => setPassword(e.target.value)} placeholder="Password" className={field} />
            </label>
            <button type="button" onClick={() => setShow(!show)} aria-label={show ? "Hide password" : "Show password"}
              className="mr-2.5 grid h-8 w-8 shrink-0 place-items-center rounded-full text-faint hover:text-ink">
              <Icon name={show ? "visibility_off" : "visibility"} size={18} />
            </button>
          </div>
        </div>
        {caps && <p className="mt-2 px-3.5 text-body text-t2">Caps Lock is on</p>}
        {error && <div className="mt-3"><ErrorNote error={error} /></div>}
        <button disabled={busy || !username || !password}
          className={cx("mt-5 flex h-12 w-full items-center justify-center gap-2 rounded-[12px] text-title font-semibold transition-colors disabled:opacity-40",
            done ? "bg-sys-green text-white" : "bg-primary text-on-primary")}>
          {done ? <><Icon name="check_circle" size={20} fill /> Welcome, {done}</>
            : busy ? <><Icon name="progress_activity" size={18} className="animate-spin" /> Signing in…</> : "Sign in"}
        </button>
      </form>

      <p className="mt-6 text-center text-body text-faint">Forgot your password? Ask your administrator.</p>
    </main>
  );
}
