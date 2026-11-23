"use client";
// Administrators create and manage staff accounts. Each account has one role, which decides its workspace.
import { useState } from "react";
import { patch, post } from "@/lib/api";
import { ago } from "@/lib/format";
import { ROLE_LABEL } from "@/lib/roles";
import { useHeal } from "@/lib/store";
import { useApi } from "@/lib/useApi";
import type { ManifestSummary, StaffUser } from "@/lib/types";
import { Sheet } from "../overlay";
import { Avatar, Button, Card, cx, Empty, ErrorNote, Field, Icon, inputCls, PageHeader, Pill, SearchInput, Skeleton } from "../ui";

export function Staff() {
  const { user } = useHeal();
  const { data, error, reload } = useApi<StaffUser[]>(user.role === "admin" ? "/api/users" : null);
  const { data: roles } = useApi<ManifestSummary[]>("/api/manifests");
  const [q, setQ] = useState("");
  const [edit, setEdit] = useState<StaffUser | "new" | null>(null);
  if (user.role !== "admin") return <Empty icon="lock" title="Administrators only" />;
  const rows = (data ?? []).filter((u) => !q || `${u.display_name} ${u.username} ${u.role}`.toLowerCase().includes(q.toLowerCase()));
  const groups = Object.entries(rows.reduce<Record<string, StaffUser[]>>((g, u) => ((g[u.role] ??= []).push(u), g), {}));

  return (
    <>
      <PageHeader eyebrow="Settings" title="Staff accounts" subtitle="Everyone signs in with their own account and picks a work type. The work type decides their agent, their workspace and what they can sign."
        actions={<><SearchInput value={q} onChange={setQ} placeholder="Search staff" className="w-56" /><Button variant="primary" icon="person_add" onClick={() => setEdit("new")}>Add staff</Button></>} />
      {error && <ErrorNote error={error} />}
      {!data && <div className="space-y-2">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-16 rounded-card" />)}</div>}
      <div className="space-y-6">
        {groups.map(([role, list]) => (
          <section key={role}>
            <h2 className="mb-2 px-4 text-[12px] font-semibold uppercase tracking-[0.06em] text-muted">{role === "admin" ? "Administrators" : ROLE_LABEL[role] ?? role}</h2>
            <Card bodyClass="p-0">
              <ul className="divide-y divide-line">
                {list.map((u) => (
                  <li key={u.id}>
                    <button onClick={() => setEdit(u)} className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-ink/[0.03]">
                      <Avatar name={u.display_name} size={36} />
                      <span className="min-w-0 flex-1">
                        <span className={cx("block truncate font-semibold", !u.active && "text-faint line-through")}>{u.display_name}</span>
                        <span className="block truncate text-[12px] text-muted">@{u.username}{u.title ? ` · ${u.title}` : ""}{u.work_types.length > 1 ? ` · also ${u.work_types.filter((w) => w !== u.role).map((w) => ROLE_LABEL[w]).join(", ")}` : ""}</span>
                      </span>
                      {!u.active && <Pill tone="critical">Disabled</Pill>}
                      <span className="hidden text-[12px] text-faint sm:block">{u.last_login_at ? `Signed in ${ago(u.last_login_at)}` : "Never signed in"}</span>
                      <Icon name="chevron_right" size={18} className="text-faint" />
                    </button>
                  </li>
                ))}
              </ul>
            </Card>
          </section>
        ))}
      </div>
      <StaffSheet key={edit === "new" ? "new" : edit?.id ?? "none"} target={edit} roles={roles ?? []} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); }} />
    </>
  );
}

function StaffSheet({ target, roles, onClose, onSaved }: {
  target: StaffUser | "new" | null; roles: ManifestSummary[]; onClose: () => void; onSaved: () => void;
}) {
  const isNew = target === "new";
  const u = isNew || !target ? null : target;
  const [f, setF] = useState({ username: u?.username ?? "", display_name: u?.display_name ?? "", title: u?.title ?? "", role: u?.role ?? "ed_nurse", password: "", active: u?.active ?? true });
  const [extra, setExtra] = useState<string[]>((u?.work_types ?? []).filter((w) => w !== u?.role));
  const [more, setMore] = useState(false);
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
    <Sheet open={!!target} onClose={onClose} title={isNew ? "Add staff" : f.display_name} subtitle={isNew ? "They can change the password after signing in." : `@${f.username}`} width={460}>
      <div className="space-y-4 rounded-card bg-surface p-4 shadow-card">
        {isNew && <Field label="Username" hint="Letters, numbers, dot, dash"><input value={f.username} onChange={set("username")} className={inputCls} autoComplete="off" /></Field>}
        <Field label="Full name"><input value={f.display_name} onChange={set("display_name")} className={inputCls} /></Field>
        <Field label="Job title" hint="Optional"><input value={f.title} onChange={set("title")} placeholder="e.g. Triage lead" className={inputCls} /></Field>
        <Field label="Main work type" hint="Their usual job">
          <select value={f.role} onChange={set("role")} className={inputCls}>
            <option value="admin">Administrator</option>
            {roles.filter((r) => r.role !== "admin").map((r) => <option key={r.role} value={r.role}>{r.display_name}</option>)}
          </select>
        </Field>
        {f.role !== "admin" && (
          <Field label="Other work types" hint="They pick one each time they sign in">
            <div className="flex flex-wrap gap-1.5">
              {extra.filter((w) => w !== f.role).map((w) => (
                <button key={w} onClick={() => setExtra(extra.filter((x) => x !== w))}
                  className="flex h-7 items-center gap-1 rounded-full bg-primary-soft pr-1.5 pl-2.5 text-[12.5px] font-medium text-primary">
                  {label(w)} <Icon name="close" size={14} />
                </button>
              ))}
              <button onClick={() => setMore(!more)} className="flex h-7 items-center gap-1 rounded-full bg-well px-2.5 text-[12.5px] font-medium text-ink-2">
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
        <Field label={isNew ? "Password" : "New password"} hint={isNew ? "At least 6 characters" : "Leave empty to keep"}>
          <input type="password" value={f.password} onChange={set("password")} className={inputCls} autoComplete="new-password" />
        </Field>
        {!isNew && (
          <label className="flex items-center justify-between rounded-[10px] bg-well px-3 py-2.5">
            <span className="font-medium">Account active</span>
            <input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} className="h-5 w-9 accent-[var(--c-green)]" />
          </label>
        )}
        {err && <ErrorNote error={err} />}
        <Button variant="primary" className="w-full" disabled={busy || !f.display_name || (isNew && (!f.username || f.password.length < 6))} onClick={save}>
          {busy ? "Saving…" : isNew ? "Create account" : "Save changes"}
        </Button>
      </div>
    </Sheet>
  );
}
