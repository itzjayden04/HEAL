"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./api";

/**
 * A request counter for screens that fetch by hand.
 * `const latest = useLatest()` once, then `const mine = latest.start()` when a request goes out and
 * `if (!mine()) return;` when the answer comes back, so a slow answer never lands after a newer one.
 * `latest.cancel()` throws away every answer still in flight without starting a request.
 */
export function useLatest() {
  const n = useRef(0);
  const ref = useRef<{ start: () => () => boolean; cancel: () => void } | null>(null);
  if (!ref.current) {
    ref.current = {
      start: () => { const mine = ++n.current; return () => mine === n.current; },
      cancel: () => { n.current++; },
    };
  }
  return ref.current;
}

/**
 * What the path asks for, ignoring a "t=" value added only to force a refresh (folder.tsx, notes, the
 * activity lists). Two paths that differ only in "t=" hold the same data, so the screen must not blank.
 */
function resourceOf(path: string) {
  const [base, query] = path.split("?");
  if (!query) return base;
  const rest = query.split("&").filter((part) => !part.startsWith("t=")).join("&");
  return rest ? `${base}?${rest}` : base;
}

export function useApi<T>(path: string | null) {
  const resource = path == null ? null : resourceOf(path);
  // data and error are kept with the resource they belong to, so the last resource's answer is never shown
  // under the new one, not even for the moment before the new answer arrives.
  const [held, setHeld] = useState<{ at: string | null; data: T | null; error: string | null }>({ at: resource, data: null, error: null });
  const [loading, setLoading] = useState(false);
  const latest = useLatest();

  const reload = useCallback(async () => {
    if (!path) return;
    const at = resourceOf(path);
    const mine = latest.start();
    setLoading(true);
    try {
      const got = await api<T>(path);
      if (!mine()) return; // a newer request went out while this one was in flight
      setHeld({ at, data: got, error: null });
    } catch (e) {
      if (!mine()) return;
      setHeld((h) => (h.at === at ? { ...h, error: (e as Error).message } : { at, data: null, error: (e as Error).message }));
    } finally {
      if (mine()) setLoading(false);
    }
  }, [path, latest]);

  useEffect(() => { reload(); }, [reload]);

  const mine = held.at === resource;
  return { data: mine ? held.data : null, error: mine ? held.error : null, loading, reload };
}
