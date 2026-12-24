"use client";
// What a clinician sees when a screen fails to draw. Without this file a single bad value anywhere in the tree
// white-screens the whole workspace, with no way back and no word about whether anything reached a patient.
// Two things matter here: a way out that does not need a keyboard shortcut or a page reload, and a plain
// statement that a drawing failure signed, sent and recorded nothing. The technical detail is kept for whoever
// has to fix it, behind a disclosure, because a stack trace in front of a nurse mid-shift helps nobody.
import { useEffect } from "react";

export default function ScreenError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => { console.error("HEAL screen error:", error); }, [error]);
  return (
    <main className="grid min-h-dvh place-items-center bg-canvas px-4">
      <div className="w-full max-w-[420px]">
        <h1 className="text-display font-bold tracking-[-0.02em]">This screen stopped working</h1>
        <p className="mt-2 text-title text-ink-2">
          Nothing was signed, sent or recorded because of it, and no patient record was changed. The rest of HEAL
          is still running.
        </p>
        <div className="mt-6 flex flex-wrap gap-2">
          <button onClick={reset}
            className="h-11 rounded-[12px] bg-primary px-5 text-title font-semibold text-on-primary">
            Try this screen again
          </button>
          <a href="/"
            className="grid h-11 place-items-center rounded-[12px] bg-surface px-5 text-title font-semibold text-ink">
            Go to Overview
          </a>
        </div>
        <details className="mt-6 rounded-[12px] bg-surface px-3.5 py-2.5">
          <summary className="cursor-pointer text-body font-medium text-muted">Technical details</summary>
          <p className="mt-2 break-words text-body text-ink-2">{error.message}</p>
          {error.digest && <p className="mt-1 text-caption text-faint">Reference {error.digest}</p>}
        </details>
        <p className="mt-6 text-body text-faint">
          If this keeps happening, tell your administrator and give them the reference above.
        </p>
      </div>
    </main>
  );
}
