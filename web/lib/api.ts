// All calls go through the Next.js proxy at /api/heal (see app/api/heal/[...path]/route.ts).
// The session token rides along as a Bearer header. The work type lives in the session on the server.
const BASE = "/api/heal";
export const TOKEN_KEY = "heal.token";
export const VIEW_AS_KEY = "heal.viewAs"; // legacy, cleared on sign-in

import { toast } from "./toast";

/** What a write says when it works. Matched on method and path, so every button gets the same feedback. */
function toastFor(method: string, path: string, body: unknown, data: unknown): string | null {
  const b = (body ?? {}) as Record<string, unknown>;
  const p = path.split("?")[0];
  const rules: [RegExp, string | (() => string)][] = [
    [/\/approvals\/\d+\/approve$/, "Approved and signed"],
    [/\/approvals\/\d+\/reject$/, "Suggestion rejected"],
    [/\/approvals\/\d+\/verify$/, "Order verified"],
    [/\/approvals\/\d+\/report$/, "Report signed"],
    [/\/notes\/\d+\/sign$/, "Signed. The document is final."],
    [/^\/api\/patients$/, "Patient registered and added to the queue"],
    [/\/vitals$/, "Vitals saved"],
    [/^\/api\/patients\/\d+\/genotype$/, () => {
      const d = (data ?? {}) as { found?: unknown[]; alerted?: boolean };
      return `Gene results saved from the report (${(d.found ?? []).length} found)${d.alerted ? ". Pharmacy alerted." : ""}`;
    }],
    [/^\/api\/tasks$/, "Task added"],
    // Task List saves as you type and tick steps: only the big moves get a toast.
    [/^\/api\/tasks\/\d+$/, () => (b.status === "done" ? "Task done" : b.status === "in_progress" ? "Task started" : b.status === "pending" ? "Task reopened"
      : b.starred === true ? "Marked as important" : b.my_day ? "Added to My Day" : "")],
    [/^\/api\/users$/, "Staff account created"],
    [/^\/api\/users\/\d+$/, () => (b.password ? "Password set. They are signed out everywhere." : "Changes saved")],
    [/^\/api\/messages$/, "Message sent"],
    [/^\/api\/messages\/\d+\/reply$/, "Reply sent"],
    [/^\/api\/message-groups$/, "Group created"],
    [/^\/api\/messages\/read-all/, "All marked as read"],
    [/^\/api\/agents\/[^/]+$/, () => (b.enabled ? "Agent resumed" : "Agent paused")],
    [/\/tools\//, () => {
      const r = ((data ?? {}) as { result?: Record<string, unknown> }).result ?? {};
      return typeof r === "object" && r && "approval_id" in r ? "Suggestion drafted. It waits for sign-off."
        : typeof r === "object" && r && "note_id" in r ? "Draft ready for you to sign"
        : typeof r === "object" && r && "task_id" in r ? "Sent to the team's task list" : "Your agent has done it";
    }],
  ];
  if (method === "GET") return null;
  for (const [re, msg] of rules) if (re.test(p)) return (typeof msg === "function" ? msg() : msg) || null;
  return null;
}

const read = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };

export class ApiError extends Error {
  constructor(message: string, public status: number) { super(message); }
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const token = read(TOKEN_KEY);
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(init?.headers ?? {}),
    },
    cache: "no-store",
  });
  if (res.status === 401 && !path.startsWith("/api/auth/login")) {
    try { localStorage.removeItem(TOKEN_KEY); } catch {}
    if (typeof window !== "undefined" && !window.location.pathname.startsWith("/login")) window.location.replace("/login");
  }
  if (res.status === 409 && typeof window !== "undefined" && !window.location.pathname.startsWith("/login")) {
    const body = await res.clone().json().catch(() => ({}));
    if (body.detail === "Choose a work type first") window.location.replace("/login");
  }
  const method = (init?.method ?? "GET").toUpperCase();
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    const detail = typeof body.detail === "string" ? body.detail : Array.isArray(body.detail) ? body.detail[0]?.msg : null;
    if (method !== "GET" && !path.startsWith("/api/auth/") && res.status !== 401) toast(detail ?? "That didn't work", "error");
    throw new ApiError(detail ?? `${res.status} ${res.statusText}`, res.status);
  }
  const data = res.status === 204 ? undefined : await res.json();
  const sent = init?.body ? (() => { try { return JSON.parse(String(init.body)); } catch { return null; } })() : null;
  const said = toastFor(method, path, sent, data);
  if (said) toast(said);
  return data as T;
}

export const post = <T,>(path: string, body: unknown) => api<T>(path, { method: "POST", body: JSON.stringify(body) });
export const patch = <T,>(path: string, body: unknown) => api<T>(path, { method: "PATCH", body: JSON.stringify(body) });
