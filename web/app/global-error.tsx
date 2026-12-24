"use client";
// The last resort: a failure in the root layout itself, where no app styling or theme is available. It replaces
// <html>, so everything here is inline — no tokens, no classes. Kept deliberately plain and legible on any
// screen, because the one thing that must still work is telling a clinician that nothing was recorded and how
// to get back in.
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="en">
      <body style={{ margin: 0, minHeight: "100dvh", display: "grid", placeItems: "center", padding: "24px",
        background: "#fbfaf7", color: "#1c1b19",
        font: "400 15px/21px -apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif" }}>
        <div style={{ maxWidth: 420, width: "100%" }}>
          <h1 style={{ margin: 0, font: "700 24px/30px inherit", letterSpacing: "-0.02em" }}>HEAL could not start</h1>
          <p style={{ margin: "8px 0 0", color: "#4a4842" }}>
            Nothing was signed, sent or recorded, and no patient record was changed.
          </p>
          <div style={{ display: "flex", gap: 8, marginTop: 24, flexWrap: "wrap" }}>
            <button onClick={reset} style={{ height: 44, padding: "0 20px", border: 0, borderRadius: 12,
              background: "#0b7b71", color: "#fff", font: "600 15px inherit", cursor: "pointer" }}>
              Try again
            </button>
            <a href="/" style={{ height: 44, padding: "0 20px", display: "grid", placeItems: "center",
              borderRadius: 12, background: "#fff", color: "#1c1b19", font: "600 15px inherit", textDecoration: "none" }}>
              Reload HEAL
            </a>
          </div>
          {error.digest && <p style={{ margin: "24px 0 0", fontSize: 12.5, color: "#716d66" }}>Reference {error.digest}</p>}
        </div>
      </body>
    </html>
  );
}
