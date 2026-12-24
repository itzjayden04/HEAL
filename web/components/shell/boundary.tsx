"use client";
// A failure fence around one screen. `app/error.tsx` catches what gets past this, but it replaces the whole
// workspace: nav gone, patient gone, no way on but a reload. A clinician mid-shift should lose the screen that
// broke and nothing else, so the fence sits inside the shell — sidebar, header and every other screen keep
// working, and the one that failed offers its own way back.
import React from "react";
import { Icon } from "../ui";

export class ViewBoundary extends React.Component<
  { children: React.ReactNode; onBack: () => void; resetKey: string },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) { return { error }; }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error("HEAL view error:", error, info.componentStack);
  }

  // Moving to another screen, or switching role, clears the failure: the next screen gets a clean mount rather
  // than inheriting the broken one's state.
  componentDidUpdate(prev: { resetKey: string }) {
    if (prev.resetKey !== this.props.resetKey && this.state.error) this.setState({ error: null });
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="grid place-items-center px-4 py-16">
        <div className="w-full max-w-[380px] text-center">
          <span className="grid h-12 w-12 place-items-center justify-self-center rounded-full bg-critical-bg text-critical">
            <Icon name="warning" size={24} fill />
          </span>
          <h2 className="mt-4 text-heading font-semibold">This screen stopped working</h2>
          <p className="mt-1.5 text-body text-ink-2">
            Nothing was signed, sent or recorded because of it. Everything else in HEAL still works — pick another
            screen from the menu, or try this one again.
          </p>
          <div className="mt-5 flex justify-center gap-2">
            <button onClick={() => this.setState({ error: null })}
              className="h-11 rounded-[12px] bg-primary px-5 text-title font-semibold text-on-primary">
              Try again
            </button>
            <button onClick={() => { this.setState({ error: null }); this.props.onBack(); }}
              className="h-11 rounded-[12px] bg-surface px-5 text-title font-semibold text-ink">
              Back to overview
            </button>
          </div>
        </div>
      </div>
    );
  }
}
