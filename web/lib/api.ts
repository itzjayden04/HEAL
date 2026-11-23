// All calls go through the Next.js proxy at /api/heal (see app/api/heal/[...path]/route.ts).
// The session token rides along as a Bearer header. The work type lives in the session on the server.
const BASE = "/api/heal";
export const TOKEN_KEY = "heal.token";
export const VIEW_AS_KEY = "heal.viewAs"; // legacy, cleared on sign-in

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
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    const detail = typeof body.detail === "string" ? body.detail : Array.isArray(body.detail) ? body.detail[0]?.msg : null;
    throw new ApiError(detail ?? `${res.status} ${res.statusText}`, res.status);
  }
  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

export const post = <T,>(path: string, body: unknown) => api<T>(path, { method: "POST", body: JSON.stringify(body) });
export const patch = <T,>(path: string, body: unknown) => api<T>(path, { method: "PATCH", body: JSON.stringify(body) });
