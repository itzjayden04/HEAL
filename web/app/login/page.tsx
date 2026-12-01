"use client";
// Sign-in: pick your role first, then your username and password. Staff can only enter their own role;
// an administrator's account can enter any role. Accounts and passwords are set by the administrator.
// The page moves: soft light drifts behind it, a heartbeat line draws across, role cards rise in and lean towards
// the pointer, and choosing a role carries its tile into the sign-in form. All of it rests under reduced motion.
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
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
const TAGLINES = ["Every role, one hospital.", "Agents do the paperwork.", "People make the decisions.", "Hand-offs that never drop."];

export default function Login() {
  const router = useRouter();
  const [roles, setRoles] = useState<WorkTypeOption[] | null>(null);
  const [role, setRole] = useState<WorkTypeOption | null>(null);
  const [leaving, setLeaving] = useState(false);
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
    setLeaving(true);
    setTimeout(() => { setRole(r); setLeaving(false); }, 260);
  }

  return (
    <div className="relative min-h-dvh overflow-hidden bg-canvas px-4">
      <Backdrop tint={role ? roleColor(role.color) : undefined} />
      <ThemeSwitch />
      {role
        ? <Credentials key={role.role} role={role} onBack={() => setRole(null)} onDone={() => router.replace("/")} />
        : <RolePicker roles={roles} error={loadError} onPick={pick} leaving={leaving} />}
    </div>
  );
}

/** Light, dark or follow the device. Saved in this browser, so the workspace opens the same way after sign-in. */
function ThemeSwitch() {
  const [pref, setPref] = useState<ThemePref>("system");
  useEffect(() => setPref(readTheme()), []);
  useEffect(() => {
    if (pref !== "system") return;
    const m = window.matchMedia("(prefers-color-scheme: dark)");
    const f = () => applyTheme("system");
    m.addEventListener("change", f);
    return () => m.removeEventListener("change", f);
  }, [pref]);
  const opts = [["light", "light_mode", "Light"], ["dark", "dark_mode", "Dark"], ["system", "contrast", "Auto"]] as const;
  return (
    <div role="radiogroup" aria-label="Appearance" className="fixed top-4 right-4 z-30 flex gap-0.5 rounded-full bg-surface/80 p-1 shadow-card backdrop-blur-xl animate-rise">
      {opts.map(([k, icon, label]) => (
        <button key={k} role="radio" aria-checked={pref === k} title={k === "system" ? "Follow my device" : `${label} mode`}
          onClick={() => { setPref(k); applyTheme(k); toast(k === "system" ? "Appearance follows your device" : `${label} mode on`, "info", { icon }); }}
          className={cx("fx-toggle flex h-8 items-center gap-1.5 rounded-full px-3 text-[12px] font-semibold",
            pref === k ? "bg-primary text-on-primary shadow-card" : "text-muted hover:text-ink")}>
          <Icon name={icon} size={16} fill={pref === k} /><span className="hidden sm:inline">{label}</span>
        </button>
      ))}
    </div>
  );
}

/** Drifting light and a heartbeat line. Purely decorative. */
function Backdrop({ tint }: { tint?: string }) {
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
      <div className="aurora aurora-a -top-40 -left-32 h-[520px] w-[520px]" style={{ background: tint ?? "var(--c-primary)", transition: "background 0.8s" }} />
      <div className="aurora aurora-b -top-24 right-[-120px] h-[460px] w-[460px]" style={{ background: "var(--c-blue)" }} />
      <div className="aurora aurora-c bottom-[-200px] left-1/3 h-[480px] w-[480px] opacity-35" style={{ background: "var(--c-mint)" }} />
      <div className="absolute inset-0 opacity-[0.35] dark:opacity-[0.18]"
        style={{ backgroundImage: "radial-gradient(color-mix(in srgb, var(--c-ink) 14%, transparent) 1px, transparent 1px)", backgroundSize: "22px 22px",
          maskImage: "radial-gradient(ellipse at 50% 30%, black 20%, transparent 70%)", WebkitMaskImage: "radial-gradient(ellipse at 50% 30%, black 20%, transparent 70%)" }} />
      <svg className="absolute top-[36px] left-0 w-full opacity-30" height="80" viewBox="0 0 1400 80" preserveAspectRatio="none">
        <path className="ecg-line" d="M0 40 H520 L545 40 L560 12 L578 70 L596 26 L610 40 H760 L772 34 L784 40 H1400"
          fill="none" stroke="var(--c-primary)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </div>
  );
}

function Mark({ size = 56 }: { size?: number }) {
  return (
    <span className="heartbeat grid place-items-center rounded-[16px] text-white shadow-float"
      style={{ width: size, height: size, background: "linear-gradient(150deg, var(--c-mint), var(--c-primary) 55%, var(--c-blue))" }}>
      <Icon name="ecg_heart" size={size * 0.54} fill />
    </span>
  );
}

function Tagline() {
  const [i, setI] = useState(0);
  useEffect(() => { const t = setInterval(() => setI((x) => (x + 1) % TAGLINES.length), 2800); return () => clearInterval(t); }, []);
  return (
    <span className="relative inline-block h-6 overflow-hidden align-bottom">
      <span key={i} className="block animate-rise font-semibold text-primary">{TAGLINES[i]}</span>
    </span>
  );
}

/** Cards lean a few degrees towards the pointer. */
function useTilt() {
  return {
    onPointerMove: (e: React.PointerEvent<HTMLElement>) => {
      if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
      const b = e.currentTarget.getBoundingClientRect();
      const x = (e.clientX - b.left) / b.width - 0.5, y = (e.clientY - b.top) / b.height - 0.5;
      e.currentTarget.style.transform = `perspective(600px) rotateX(${(-y * 6).toFixed(2)}deg) rotateY(${(x * 8).toFixed(2)}deg) translateY(-3px)`;
    },
    onPointerLeave: (e: React.PointerEvent<HTMLElement>) => { e.currentTarget.style.transform = ""; },
  };
}

function RolePicker({ roles, error, onPick, leaving }: { roles: WorkTypeOption[] | null; error: string | null; onPick: (r: WorkTypeOption) => void; leaving: boolean }) {
  const [q, setQ] = useState("");
  const [group, setGroup] = useState<string>("all");
  const [last, setLast] = useState<string | null>(null);
  const tilt = useTilt();
  useEffect(() => { try { setLast(localStorage.getItem(LAST_ROLE)); } catch {} }, []);
  const matches = (roles ?? []).filter((o) => !q || `${o.display_name} ${o.summary ?? ""} ${o.role}`.toLowerCase().includes(q.toLowerCase()));
  const shown = matches.filter((o) => group === "all" || (o.group ?? "Operations") === group);
  const groups = GROUP_ORDER.map((g) => [g, shown.filter((o) => (o.group ?? "Operations") === g)] as const).filter(([, l]) => l.length);
  const recent = roles?.find((r) => r.role === last);
  const present = GROUP_ORDER.filter((g) => (roles ?? []).some((o) => (o.group ?? "Operations") === g));

  return (
    <main className={cx("relative mx-auto w-full max-w-[960px] py-12", leaving ? "zoom-away" : "page-enter")}>
      <div className="mb-8 flex flex-col items-center text-center">
        <Mark />
        <p className="mt-5 text-[12px] font-semibold uppercase tracking-[0.08em] text-muted">{greeting()}</p>
        <h1 className="mt-1 text-[32px] leading-[38px] font-bold tracking-[-0.035em]">Sign in to HEAL</h1>
        <p className="mt-1.5 text-muted">Choose your role. <Tagline /></p>
      </div>

      <div className="mx-auto flex max-w-[560px] flex-col gap-3">
        <label className="flex h-12 items-center gap-2 rounded-card bg-surface/90 px-4 shadow-card backdrop-blur transition-shadow focus-within:shadow-float focus-within:ring-2 focus-within:ring-primary/25">
          <Icon name="search" size={19} className="text-faint" />
          <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find your role, e.g. midwife"
            onKeyDown={(e) => { if (e.key === "Enter" && shown[0]) onPick(shown[0]); }}
            className="min-w-0 flex-1 bg-transparent text-[15px] outline-none placeholder:text-faint" />
          {q && <span className="text-[12px] text-faint tnum">{shown.length} found · Enter picks the first</span>}
        </label>
        {recent && !q && (
          <button onClick={() => onPick(recent)} style={{ ["--fx" as string]: roleColor(recent.color) }}
            className="fx-primary flex items-center gap-3 rounded-card bg-primary-soft px-3 py-3 text-left animate-rise">
            <IconTile icon={recent.icon} color={roleColor(recent.color)} size={40} />
            <span className="min-w-0 flex-1">
              <span className="block text-[12px] font-medium text-muted">Continue as</span>
              <span className="block text-[16px] font-semibold">{recent.display_name}</span>
            </span>
            <span className="grid h-9 w-9 place-items-center rounded-full bg-primary text-on-primary"><Icon name="arrow_forward" size={18} /></span>
          </button>
        )}
      </div>

      {roles && (
        <div className="mx-auto mt-6 max-w-[720px]">
          <div className="mb-2 flex items-center justify-between px-1">
            <p className="text-[12px] font-semibold uppercase tracking-[0.06em] text-muted">Departments</p>
            <button onClick={() => setGroup("all")} aria-pressed={group === "all"}
              className={cx("fx-toggle flex h-7 items-center gap-1.5 rounded-full px-3 text-[12px] font-semibold",
                group === "all" ? "bg-primary text-on-primary" : "text-primary hover:bg-primary-soft")}>
              <Icon name="apps" size={15} /> All roles <span className={cx("tnum", group === "all" ? "text-on-primary/70" : "text-faint")}>{matches.length}</span>
            </button>
          </div>
          <div role="tablist" aria-label="Filter roles by department" className="stagger grid grid-cols-2 gap-2 sm:grid-cols-3">
            {present.map((g) => {
              const on = group === g;
              const n = matches.filter((o) => (o.group ?? "Operations") === g).length;
              return (
                <button key={g} role="tab" aria-selected={on} onClick={() => setGroup(on ? "all" : g)} disabled={!n}
                  className={cx("fx-toggle flex items-center gap-2.5 rounded-2xl border px-3 py-2.5 text-left disabled:opacity-40",
                    on ? "border-primary bg-primary-soft shadow-card" : "border-line bg-surface/80 backdrop-blur hover:border-line-strong")}>
                  <span className={cx("grid h-8 w-8 shrink-0 place-items-center rounded-[10px]", on ? "bg-primary text-on-primary" : "bg-well text-muted")}>
                    <Icon name={GROUP_ICON[g] ?? "group"} size={17} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className={cx("block truncate text-[13px] font-semibold", on ? "text-primary" : "text-ink")}>{g}</span>
                    <span className="block text-[11.5px] text-muted tnum">{n} {n === 1 ? "role" : "roles"}</span>
                  </span>
                  {on && <Icon name="close" size={15} className="text-primary" />}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {error && <div className="mx-auto mt-4 max-w-[560px]"><ErrorNote error={error} /></div>}
      {!roles && !error && (
        <div className="mt-10 grid grid-cols-2 gap-2.5 sm:grid-cols-3">
          {Array.from({ length: 9 }, (_, i) => <div key={i} className="h-[74px] animate-shimmer rounded-card bg-surface/70" />)}
        </div>
      )}
      <div className="mt-8 space-y-7">
        {groups.map(([g, list]) => (
          <section key={`${g}-${group}-${q}`}>
            <h2 className="mb-2.5 flex items-center gap-2 px-1 text-[12px] font-semibold uppercase tracking-[0.06em] text-muted">
              <Icon name={GROUP_ICON[g] ?? "group"} size={15} />{g}<span className="h-px flex-1 bg-line" /><span className="tnum text-faint">{list.length}</span>
            </h2>
            <div className="stagger grid grid-cols-2 gap-2.5 sm:grid-cols-3">
              {list.map((o) => (
                <button key={o.role} onClick={() => onPick(o)} {...tilt} style={{ ["--tint" as string]: roleColor(o.color) }}
                  className="role-card group flex items-center gap-3 rounded-card border border-transparent bg-surface/90 p-3 text-left shadow-card backdrop-blur hover:border-line">
                  <span className="role-tile"><IconTile icon={o.icon} color={roleColor(o.color)} size={38} /></span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[14px] font-semibold">{o.display_name}</span>
                    {o.summary && <span className="line-clamp-1 text-[12px] text-muted">{o.summary}</span>}
                  </span>
                  <span className="role-go text-primary"><Icon name="arrow_forward" size={18} /></span>
                </button>
              ))}
            </div>
          </section>
        ))}
        {roles && !groups.length && (
          <div className="flex flex-col items-center py-10 text-center animate-rise">
            <span className="buddy-bob"><IconTile icon="person_search" size={48} /></span>
            <p className="mt-3 font-semibold">No role matches “{q}”</p>
            <button onClick={() => { setQ(""); setGroup("all"); }} className="fx-soft mt-3 rounded-full border border-line bg-surface px-4 py-1.5 text-[13px] font-semibold">Show all roles</button>
          </div>
        )}
      </div>
      <p className="mt-12 flex items-center justify-center gap-1.5 text-[12px] text-faint">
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
  const [done, setDone] = useState<string | null>(null);
  const [caps, setCaps] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [shake, setShake] = useState(0);
  const user = useRef<HTMLInputElement>(null);
  useEffect(() => { user.current?.focus(); }, []);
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
      setShake((n) => n + 1);
      setBusy(false);
    }
  }

  const field = "h-12 w-full bg-transparent px-4 text-[15px] text-ink outline-none placeholder:text-faint";
  const color = useMemo(() => roleColor(role.color), [role.color]);
  const capsCheck = (e: React.KeyboardEvent) => setCaps(e.getModifierState?.("CapsLock") ?? false);
  return (
    <main className={cx("relative mx-auto grid min-h-dvh w-full max-w-[400px] place-items-center py-10", done && "zoom-away")}>
      <div className="w-full">
        <button onClick={onBack} className="fx-soft mb-6 flex items-center gap-1 rounded-full px-2 py-1 text-[13px] font-semibold text-primary animate-rise">
          <Icon name="chevron_left" size={18} /> Change role
        </button>
        <div className="rounded-[28px] bg-surface/85 p-6 shadow-float backdrop-blur-xl">
          <div className="mb-6 flex flex-col items-center text-center">
            <span className="morph-in"><IconTile icon={role.icon} color={color} size={64} /></span>
            <h1 className="mt-4 text-[26px] font-bold tracking-[-0.03em] animate-rise">{role.display_name}</h1>
            {role.summary && <p className="mt-1 text-[13.5px] text-muted animate-rise">{role.summary}</p>}
          </div>
          <form onSubmit={submit} className="stagger space-y-4">
            <div key={shake} className={cx("overflow-hidden rounded-card bg-canvas ring-1 ring-line transition-shadow focus-within:ring-2 focus-within:ring-primary/40", shake > 0 && "shake")}>
              <label className="flex items-center border-b border-line">
                <span className="sr-only">Username</span>
                <Icon name="person" size={19} className="ml-4 text-faint" />
                <input ref={user} autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} placeholder="Username" className={field} />
              </label>
              <label className="flex items-center">
                <span className="sr-only">Password</span>
                <Icon name="lock" size={19} className="ml-4 text-faint" />
                <input type={show ? "text" : "password"} autoComplete="current-password" value={password} onKeyUp={capsCheck} onKeyDown={capsCheck}
                  onChange={(e) => setPassword(e.target.value)} placeholder="Password" className={field} />
                <button type="button" onClick={() => setShow(!show)} aria-label={show ? "Hide password" : "Show password"} className="fx-icon mr-3 grid h-8 w-8 place-items-center rounded-full text-faint hover:text-ink">
                  <Icon name={show ? "visibility_off" : "visibility"} size={18} />
                </button>
              </label>
            </div>
            {caps && <p className="flex items-center gap-1.5 text-[12px] font-medium text-t2 animate-rise"><Icon name="keyboard_capslock" size={15} /> Caps Lock is on</p>}
            {error && <ErrorNote error={error} />}
            <button disabled={busy || !username || !password} style={{ ["--fx" as string]: done ? "var(--c-green)" : color }}
              className={cx("fx-primary flex h-12 w-full items-center justify-center gap-2 rounded-card text-[15px] font-semibold shadow-card transition-colors disabled:opacity-40",
                done ? "bg-sys-green text-white" : "bg-primary text-on-primary")}>
              {done ? <span className="fx-done flex items-center gap-2"><Icon name="check_circle" size={20} fill /> Welcome, {done}</span>
                : busy ? <><Icon name="progress_activity" size={18} className="animate-spin" /> Signing in…</> : <>Sign in <Icon name="arrow_forward" size={18} /></>}
            </button>
          </form>
        </div>
        <p className="mt-6 text-center text-[12px] text-faint">Forgot your password? Ask your administrator. <span className="hidden sm:inline">Esc goes back.</span></p>
      </div>
    </main>
  );
}
