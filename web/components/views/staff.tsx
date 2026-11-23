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
      <PageHeader eyebrow="Settings" title="Staff accounts" subtitle="Everyone signs in with their own account. The role decides which workspace they see and what they can sign."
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
                        <span className="block truncate text-[12px] text-muted">@{u.username}{u.title ? ` · ${u.title}` : ""}</span>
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
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });

  async function save() {
    setBusy(true); setErr(null);
    try {
      if (isNew) await post("/api/users", { ...f, title: f.title || null });
      else if (u) await patch(`/api/users/${u.id}`, { display_name: f.display_name, title: f.title || null, role: f.role, active: f.active, password: f.password || null });
      onSaved();
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }

  return (
    <Sheet open={!!target} onClose={onClose} title={isNew ? "Add staff" : f.display_name} subtitle={isNew ? "They can change the password after signing in." : `@${f.username}`} width={460}>
      <div className="space-y-4 rounded-card bg-surface p-4 shadow-card">
        {isNew && <Field label="Username" hint="Letters, numbers, dot, dash"><input value={f.username} onChange={set("username")} className={inputCls} autoComplete="off" /></Field>}
        <Field label="Full name"><input value={f.display_name} onChange={set("display_name")} className={inputCls} /></Field>
        <Field label="Job title" hint="Optional"><input value={f.title} onChange={set("title")} placeholder="e.g. Triage lead" className={inputCls} /></Field>
        <Field label="Role">
          <select value={f.role} onChange={set("role")} className={inputCls}>
            <option value="admin">Administrator</option>
            {roles.filter((r) => r.role !== "admin").map((r) => <option key={r.role} value={r.role}>{r.display_name}</option>)}
          </select>
        </Field>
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
