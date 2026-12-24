"use client";
// Administrators manage every staff account: who is on, what they did this week, and their sign-in details.
// Staff cannot change their own password; the administrator sets it here and can read the current one.
// Passwords stay hidden until the administrator asks to see one, and every look is written to the audit log.
import { useEffect, useRef, useState } from "react";
import { api, patch, post } from "@/lib/api";
import { ago } from "@/lib/format";
import { ROLE_LABEL } from "@/lib/roles";
import { useHeal } from "@/lib/store";
import { toast } from "@/lib/toast";
import { useApi } from "@/lib/useApi";
import type { ManifestSummary, StaffStat, StaffStats, StaffUser } from "@/lib/types";
import { Sheet } from "../overlay";
import { Avatar, Button, Card, cx, Dot, Empty, ErrorNote, Field, Figures, Icon, Info, inputCls, PageHeader, Pill, SearchInput, Segmented, Skeleton } from "../ui";

type Sort = "role" | "active" | "online";

export function Staff() {
  const { user } = useHeal();
  const isAdmin = user.role === "admin";
  const { data, error, reload } = useApi<StaffUser[]>(isAdmin ? "/api/users" : null);
  const { data: stats, reload: reloadStats } = useApi<StaffStats>(isAdmin ? "/api/staff/stats" : null);
  const { data: roles } = useApi<ManifestSummary[]>("/api/manifests");
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<Sort>("role");
  const [edit, setEdit] = useState<StaffUser | "new" | null>(null);
  if (!isAdmin) return <Empty icon="lock" title="Administrators only" />;
  const stat = new Map((stats?.users ?? []).map((s) => [s.id, s]));
  const rows = (data ?? []).filter((u) => !q || `${u.display_name} ${u.username} ${ROLE_LABEL[u.role]}`.toLowerCase().includes(q.toLowerCase()));
  const t = stats?.totals;
  const groups: [string, StaffUser[]][] = sort === "role"
    ? Object.entries(rows.reduce<Record<string, StaffUser[]>>((g, u) => ((g[u.role] ??= []).push(u), g), {}))
    : [[sort === "online" ? "Signed in now" : "Most active this week", rows
        .filter((u) => sort !== "online" || stat.get(u.id)?.online)
        .sort((a, b) => (stat.get(b.id)?.actions_7d ?? 0) - (stat.get(a.id)?.actions_7d ?? 0))]];

  return (
    <>
      <PageHeader eyebrow="Administration" title="Staff" info="Staff"
        subtitle="Every account, what each person has done this week, and their sign-in details. Only you can set passwords."
        actions={<><SearchInput value={q} onChange={setQ} placeholder="Search staff" className="w-56" /><Button variant="primary" icon="person_add" onClick={() => setEdit("new")}>Add staff</Button></>} />
      <Figures items={[
        { label: "Signed in now", value: t ? t.online : "–", info: "Online", hint: t ? `of ${t.active} active accounts` : undefined },
        { label: "Actions in 24 hours", value: t?.actions_24h ?? "–", hint: "Sign-offs, jobs, notes, sign-ins" },
        { label: "Never signed in", value: t?.never_signed_in ?? "–", tone: t?.never_signed_in ? "warn" : undefined, hint: t?.disabled ? `${t.disabled} disabled` : "No disabled accounts" },
        { label: "Password views, 7 days", value: t?.password_views_7d ?? "–", info: "Audit log", hint: "Each one is in the audit log" },
      ]} />
      <div className="mb-4 flex items-center gap-3">
        <Segmented value={sort} onChange={setSort} options={[{ id: "role", label: "By role" }, { id: "active", label: "Most active" }, { id: "online", label: "Online" }]} />
      </div>
      {error && <ErrorNote error={error} />}
      {!data && <div className="space-y-2">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-16 rounded-card" />)}</div>}
      <div className="space-y-6">
        {groups.map(([role, list]) => (
          <section key={role}>
            <h2 className="mb-2 px-4 text-caption font-semibold uppercase tracking-[0.06em] text-muted">
              {sort !== "role" ? role : role === "admin" ? "Administrators" : ROLE_LABEL[role] ?? role}
            </h2>
            <Card bodyClass="p-0">
              {!list.length && <p className="px-4 py-4 text-muted">Nobody yet.</p>}
              <ul className="divide-y divide-line">
                {list.map((u) => <StaffRow key={u.id} u={u} s={stat.get(u.id)} onOpen={() => setEdit(u)} />)}
              </ul>
            </Card>
          </section>
        ))}
      </div>
      <StaffSheet key={edit === "new" ? "new" : edit?.id ?? "none"} target={edit} stat={edit && edit !== "new" ? stat.get(edit.id) : undefined}
        roles={roles ?? []} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); reloadStats(); }} />
    </>
  );
}

function StaffRow({ u, s, onOpen }: { u: StaffUser; s?: StaffStat; onOpen: () => void }) {
  return (
    <li>
      <button onClick={onOpen} className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-ink/[0.03]">
        <span className="relative">
          <Avatar name={u.display_name} size={36} />
          {s?.online && <span className="absolute -right-0.5 -bottom-0.5 h-3 w-3 rounded-full bg-sys-green ring-2 ring-surface" title="Signed in now" />}
        </span>
        <span className="min-w-0 flex-1">
          <span className={cx("block truncate font-semibold", !u.active && "text-faint line-through")}>{u.display_name}</span>
          <span className="block truncate text-caption text-muted">@{u.username} · {ROLE_LABEL[u.role]}{u.work_types.length > 1 ? ` · also ${u.work_types.filter((w) => w !== u.role).map((w) => ROLE_LABEL[w]).join(", ")}` : ""}</span>
        </span>
        {!u.active && <Pill tone="critical">Disabled</Pill>}
        {s && (
          <span className="hidden items-center gap-4 text-caption text-muted tnum md:flex">
            <span title="Actions in the last 7 days"><b className="text-ink">{s.actions_7d}</b> actions</span>
            <span title="Approvals, verifications and reports in 7 days"><b className="text-ink">{s.approvals_7d}</b> sign-offs</span>
            <span title="Jobs marked done in 7 days"><b className="text-ink">{s.tasks_done_7d}</b> jobs</span>
          </span>
        )}
        <span className="hidden w-32 text-right text-caption text-faint sm:block">{u.last_login_at ? `Signed in ${ago(u.last_login_at)}` : "Never signed in"}</span>
        <Icon name="chevron_right" size={18} className="text-faint" />
      </button>
    </li>
  );
}

function PasswordReveal({ userId }: { userId: number }) {
  const [pw, setPw] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // One timer, cleared on every reveal. An old timer used to hide a newer password early.
  const hideAt = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (hideAt.current) clearTimeout(hideAt.current); }, []);
  async function reveal() {
    if (hideAt.current) { clearTimeout(hideAt.current); hideAt.current = null; }
    if (pw) { setPw(null); return; }
    setBusy(true); setFailed(null);
    try {
      const r = await api<{ password: string | null; note: string | null }>(`/api/users/${userId}/password`);
      setPw(r.password); setNote(r.note);
      // A reveal that answered with no password is not a blank password: say which it was.
      if (r.password) hideAt.current = setTimeout(() => setPw(null), 15000);
      else if (!r.note) setFailed("There is no password on record for this account. Set one instead.");
    } catch (e) { setFailed((e as Error).message); } finally { setBusy(false); }
  }
  return (
    <div className="rounded-[10px] bg-well px-3 py-2.5">
      <div className="flex items-center gap-2">
        <Icon name="key" size={17} className="text-faint" />
        <span className="flex-1 font-mono text-body tracking-wide">{pw ?? "••••••••"}</span>
        {pw && <Button size="sm" variant="ghost" icon="content_copy" onClick={() => { navigator.clipboard?.writeText(pw); toast("Password copied"); }}>Copy</Button>}
        <Button size="sm" variant="secondary" icon={pw ? "visibility_off" : "visibility"} disabled={busy} onClick={reveal}>{pw ? "Hide" : "Show"}</Button>
      </div>
      {failed && <p role="alert" className="mt-1.5 text-caption text-critical">{failed}</p>}
      <p className="mt-1.5 text-caption text-muted">{note ?? "Showing it is recorded in the audit log. It hides again after 15 seconds."}</p>
    </div>
  );
}

function StaffSheet({ target, stat, roles, onClose, onSaved }: {
  target: StaffUser | "new" | null; stat?: StaffStat; roles: ManifestSummary[]; onClose: () => void; onSaved: () => void;
}) {
  const isNew = target === "new";
  const u = isNew || !target ? null : target;
  const [f, setF] = useState({ username: u?.username ?? "", display_name: u?.display_name ?? "", title: u?.title ?? "", role: u?.role ?? "ed_nurse", password: "", active: u?.active ?? true });
  const [extra, setExtra] = useState<string[]>((u?.work_types ?? []).filter((w) => w !== u?.role));
  const [more, setMore] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const label = (r: string) => roles.find((x) => x.role === r)?.display_name ?? ROLE_LABEL[r];
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });

  async function save() {
    setBusy(true); setErr(null);
    try {
      const work_types = extra.filter((w) => w !== f.role);
      if (isNew) await post("/api/users", { ...f, title: f.title || null, work_types });
      else if (u) await patch(`/api/users/${u.id}`, { display_name: f.display_name, title: f.title || null, role: f.role, active: f.active, password: f.password || null, work_types });
      onSaved();
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }

  return (
    <Sheet open={!!target} onClose={onClose} title={isNew ? "Add staff" : f.display_name} subtitle={isNew ? "You set their password. They can't change it themselves." : `@${f.username}`} width={460}>
      {stat && (
        <div className="mb-4 grid grid-cols-3 gap-2 text-center">
          {[["Actions", stat.actions_7d], ["Sign-offs", stat.approvals_7d], ["Notes signed", stat.notes_signed]].map(([k, v]) => (
            <div key={k} className="rounded-card bg-surface py-2.5 shadow-card"><p className="text-heading font-bold tnum">{v}</p><p className="text-caption text-muted">{k}{k !== "Notes signed" ? ", 7 days" : ""}</p></div>
          ))}
          <p className="col-span-3 flex items-center justify-center gap-1.5 text-caption text-muted">
            <Dot className={stat.online ? "bg-sys-green" : "bg-line-strong"} />
            {stat.online ? `Signed in now${stat.online_as ? ` as ${ROLE_LABEL[stat.online_as]}` : ""}` : stat.last_action_at ? `Last active ${ago(stat.last_action_at)}` : "No activity this week"}
          </p>
        </div>
      )}
      <div className="space-y-4 rounded-card bg-surface p-4 shadow-card">
        {isNew && <Field label="Username" hint="Letters, numbers, dot, dash"><input value={f.username} onChange={set("username")} className={inputCls} autoComplete="off" /></Field>}
        <Field label="Full name"><input value={f.display_name} onChange={set("display_name")} className={inputCls} /></Field>
        <Field label="Job title" hint="Optional"><input value={f.title} onChange={set("title")} placeholder="e.g. Triage lead" className={inputCls} /></Field>
        <Field label="Role" hint="Decides the page they sign in to" info="Work type">
          <select value={f.role} onChange={set("role")} className={inputCls}>
            <option value="admin">Administrator</option>
            {roles.filter((r) => r.role !== "admin").map((r) => <option key={r.role} value={r.role}>{r.display_name}</option>)}
          </select>
        </Field>
        {f.role !== "admin" && (
          <Field label="Also covers" hint="Optional, they pick one at sign-in">
            <div className="flex flex-wrap gap-1.5">
              {extra.filter((w) => w !== f.role).map((w) => (
                <button key={w} onClick={() => setExtra(extra.filter((x) => x !== w))}
                  className="flex h-7 items-center gap-1 rounded-full bg-primary-soft pr-1.5 pl-2.5 text-body font-medium text-primary">
                  {label(w)} <Icon name="close" size={14} />
                </button>
              ))}
              <button onClick={() => setMore(!more)} className="flex h-7 items-center gap-1 rounded-full bg-well px-2.5 text-body font-medium text-ink-2">
                <Icon name={more ? "expand_less" : "add"} size={15} /> {more ? "Done" : "Add"}
              </button>
            </div>
            {more && (
              <div className="mt-2 max-h-52 overflow-y-auto rounded-[10px] bg-well p-1 scrollbar-thin">
                {roles.filter((r) => r.role !== "admin" && r.role !== f.role).map((r) => (
                  <label key={r.role} className="flex items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-ink/[0.04]">
                    <input type="checkbox" checked={extra.includes(r.role)} className="accent-[var(--c-primary)]"
                      onChange={(e) => setExtra(e.target.checked ? [...extra, r.role] : extra.filter((x) => x !== r.role))} />
                    <span className="flex-1">{r.display_name}</span>
                  </label>
                ))}
              </div>
            )}
          </Field>
        )}
        {u && (
          <div>
            <p className="mb-1 flex items-center gap-1 text-caption font-medium text-ink-2">Current password <Info text="Only administrators can see this. Staff can't change their own password, so you set it below." /></p>
            <PasswordReveal userId={u.id} />
          </div>
        )}
        <Field label={isNew ? "Password" : "Set a new password"} hint={isNew ? "At least 4 characters" : "Leave empty to keep"}>
          <div className="relative">
            <input type={showNew ? "text" : "password"} value={f.password} onChange={set("password")} className={cx(inputCls, "pr-10")} autoComplete="new-password" />
            <button type="button" onClick={() => setShowNew(!showNew)} aria-label={showNew ? "Hide" : "Show"} className="absolute top-1/2 right-2 grid h-7 w-7 -translate-y-1/2 place-items-center rounded-full text-faint hover:text-ink">
              <Icon name={showNew ? "visibility_off" : "visibility"} size={17} />
            </button>
          </div>
        </Field>
        {!isNew && (
          <label className="flex items-center justify-between rounded-[10px] bg-well px-3 py-2.5">
            <span className="font-medium">Account active</span>
            <input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} className="h-5 w-9 accent-[var(--c-green)]" />
          </label>
        )}
        {err && <ErrorNote error={err} />}
        <Button variant="primary" className="w-full" disabled={busy || !f.display_name || (isNew && (!f.username || f.password.length < 4))} onClick={save}>
          {busy ? "Saving…" : isNew ? "Create account" : "Save changes"}
        </Button>
      </div>
    </Sheet>
  );
}
