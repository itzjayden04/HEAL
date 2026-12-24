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
    // Signing is deliberate and two-stage now, so the confirmation says what was signed, not that something was.
    [/\/approvals\/\d+\/approve$/, () => {
      const d = (data ?? {}) as { action?: string; payload?: Record<string, unknown> };
      const p = d.payload ?? {};
      if (d.action === "medication_order" && p.drug) return `Signed: ${[p.drug, p.dose, p.unit, p.route].filter(Boolean).join(" ")}`;
      if (d.action === "imaging_order" && p.study) return `Signed: ${p.study}`;
      if (d.action === "triage_level" && p.level != null) return `Signed: triage level ${p.level}`;
      return "Signed";
    }],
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
const write = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch {} };

// ---------------------------------------------------------------- when a session ends
/** Why the last session ended, and the page it ended on. The sign-in screen reads both: a doctor who was
 *  signed out half-way through a wizard is told what happened and put back where they were. */
export const SIGNED_OUT_KEY = "heal.signedOut";
export const RETURN_TO_KEY = "heal.returnTo";

export type SignOutReason = "expired" | "work_type";

/** Read once and clear, so the message shows on the sign-in screen and not on every later visit. */
function take(key: string): string | null {
  const v = read(key);
  if (v != null) { try { localStorage.removeItem(key); } catch {} }
  return v;
}
export const takeSignOutReason = () => take(SIGNED_OUT_KEY) as SignOutReason | null;
export const takeReturnTo = () => take(RETURN_TO_KEY);

function endSession(reason: SignOutReason) {
  try { localStorage.removeItem(TOKEN_KEY); } catch {}
  write(SIGNED_OUT_KEY, reason);
  // Hash and all: the view a person was on lives in the hash, so this is what carries them back to it.
  const here = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  if (!here.startsWith("/login")) write(RETURN_TO_KEY, here);
  window.location.replace(`/login?reason=${reason}`);
}

// ---------------------------------------------------------------- when a call fails
/**
 * What a failure says to the person in front of the screen: what happened, then what to do next.
 * The server's own `detail` is written for clinicians and is used as it stands. "404 Not Found" is not,
 * so the status line is kept as technical detail for a disclosure instead of being shown as the message.
 */
const PLAIN: Record<number, string> = {
  0: "Can’t reach the HEAL server. Check your connection and try again. Nothing you typed has been lost.",
  400: "HEAL could not accept that. Check what you entered and try again.",
  401: "Your session has ended. Sign in again to carry on.",
  403: "Your work type is not allowed to do that. Ask the person whose job it is, or an administrator.",
  404: "That record is not there any more. Refresh the page and look for it again.",
  409: "Someone changed this before you. Refresh the page and read it again before you repeat your change.",
  422: "Some of what was sent was not accepted. Check the fields and try again.",
  429: "HEAL is busy right now. Wait a moment, then try again.",
};
const SERVER_FAULT = "The HEAL server could not finish that. Nothing was saved. Try again in a moment; if it keeps happening, call IT.";

export const plainError = (status: number) => PLAIN[status] ?? (status >= 500 ? SERVER_FAULT : "That did not work. Try it again.");

export class ApiError extends Error {
  /** `message` is for the clinician. `technical` is the raw status line, for a "Technical details" disclosure. */
  constructor(message: string, public status: number, public technical?: string) { super(message); }
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const token = read(TOKEN_KEY);
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, {
      ...init,
      headers: {
        "content-type": "application/json",
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(init?.headers ?? {}),
      },
      cache: "no-store",
    });
  } catch (e) {
    // The network, not the server. "TypeError: Failed to fetch" means nothing at a bedside.
    throw new ApiError(plainError(0), 0, `${(e as Error).name}: ${(e as Error).message} (${BASE}${path})`);
  }
  if (res.status === 401 && !path.startsWith("/api/auth/login")) {
    try { localStorage.removeItem(TOKEN_KEY); } catch {}
    if (typeof window !== "undefined" && !window.location.pathname.startsWith("/login")) endSession("expired");
  }
  if (res.status === 409 && typeof window !== "undefined" && !window.location.pathname.startsWith("/login")) {
    const body = await res.clone().json().catch(() => ({}));
    if (body.detail === "Choose a work type first") endSession("work_type");
  }
  const method = (init?.method ?? "GET").toUpperCase();
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    // A string detail is the server speaking plainly to the clinician. A list is FastAPI's field validation,
    // which is not, so it stays with the technical detail and the status gets the plain sentence.
    const detail = typeof body.detail === "string" ? body.detail : null;
    const fieldError = Array.isArray(body.detail) ? body.detail[0]?.msg : null;
    const said = detail ?? plainError(res.status);
    const technical = [`HTTP ${res.status} ${res.statusText}`, fieldError, `${method} ${path}`].filter(Boolean).join(" · ");
    // The toast says the plain sentence only. The status line goes with the error, for a screen that can
    // put it behind a "Technical details" disclosure.
    if (method !== "GET" && !path.startsWith("/api/auth/") && res.status !== 401) toast(said, "error");
    throw new ApiError(said, res.status, technical);
  }
  const data = res.status === 204 ? undefined : await res.json();
  const sent = init?.body ? (() => { try { return JSON.parse(String(init.body)); } catch { return null; } })() : null;
  const said = toastFor(method, path, sent, data);
  if (said) toast(said);
  return data as T;
}

export const post = <T,>(path: string, body: unknown) => api<T>(path, { method: "POST", body: JSON.stringify(body) });
export const patch = <T,>(path: string, body: unknown) => api<T>(path, { method: "PATCH", body: JSON.stringify(body) });
