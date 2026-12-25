"use client";
// Customise: how HEAL looks and where its panels sit, for this person. Opened from the account menu.
// Appearance and look live in lib/theme.ts and lib/prefs.ts, panels in lib/layout.ts. Every change applies at once.
import { useEffect, useState } from "react";
import { type Device, useDevice } from "@/lib/device";
import { PANEL, type PanelId, PRESETS, type Slot, slotOf, slotPanel, SLOTS } from "@/lib/layout";
import { DEFAULT_LOOK, type Look, useLook } from "@/lib/prefs";
import { useHeal } from "@/lib/store";
import { applyTheme, readTheme, revealTheme, type ThemePref } from "@/lib/theme";
import { Glide } from "../motion";
import { Sheet } from "../overlay";
import { Button, cx, Icon, Kbd } from "../ui";

const isMac = () => typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
/** The keyboard shortcut of each panel, as this computer writes it. */
export const panelKeys = (): Record<PanelId, string> =>
  (isMac() ? { nav: "⌘B", work: "⌘J", liaison: "⌘⌥B" } : { nav: "Ctrl+B", work: "Ctrl+J", liaison: "Ctrl+Alt+B" });

const SIDE: Record<Slot, { label: string; on: string; off: string }> = {
  left: { label: "Left", on: "left_panel_close", off: "left_panel_open" },
  bottom: { label: "Bottom", on: "bottom_panel_close", off: "bottom_panel_open" },
  right: { label: "Right", on: "right_panel_close", off: "right_panel_open" },
};

/** One row of equal choices with the mark sliding between them. */
function Choice<T extends string>({ label, value, onPick, options }: {
  label: string; value: T; onPick: (v: T, e: React.MouseEvent) => void; options: { id: T; label: string; icon: string }[];
}) {
  return (
    <div role="group" aria-label={label} data-glide className="isolate grid auto-cols-fr grid-flow-col gap-1 rounded-[11px] bg-well p-1">
      {options.map((o) => (
        <button key={o.id} type="button" onClick={(e) => onPick(o.id, e)} aria-pressed={value === o.id}
          className={cx("fx-toggle relative flex min-h-12 flex-col items-center justify-center gap-0.5 rounded-[8px] px-1 py-1 text-caption font-semibold",
            value === o.id ? "text-ink" : "text-muted hover:text-ink")}>
          {value === o.id && <Glide className="inset-0 rounded-[8px] bg-seg shadow-[0_1px_3px_rgb(0_0_0/0.12)]" />}
          <Icon name={o.icon} size={18} fill={value === o.id} />{o.label}
        </button>
      ))}
    </div>
  );
}

export function ThemeChoice() {
  const [theme, setTheme] = useState<ThemePref>("light");
  useEffect(() => setTheme(readTheme()), []);
  useEffect(() => {
    if (theme !== "system") return;
    const m = window.matchMedia("(prefers-color-scheme: dark)");
    const f = () => applyTheme("system");
    m.addEventListener("change", f);
    return () => m.removeEventListener("change", f);
  }, [theme]);
  return (
    <Choice label="Appearance" value={theme} onPick={(t, e) => {
      const r = e.currentTarget.getBoundingClientRect();
      setTheme(t);
      revealTheme(t, r.left + r.width / 2, r.top + r.height / 2);
    }} options={[{ id: "light", icon: "light_mode", label: "Light" }, { id: "dark", icon: "dark_mode", label: "Dark" }, { id: "system", icon: "contrast", label: "Auto" }]} />
  );
}

/** Left, bottom, right: one press shows or hides that side. A tablet keeps its menu where it is. */
export function PanelSwitches() {
  const { layout, flipSlot } = useHeal();
  const device = useDevice();
  const keys = panelKeys();
  return (
    <div role="group" aria-label="Panels" className="grid grid-cols-3 gap-1 rounded-[11px] bg-well p-1">
      {SLOTS.map((s) => {
        const p = slotPanel(layout, s);
        const on = !!layout.slots[s];
        const fixed = device !== "desktop" && p === "nav";
        return (
          <button key={s} type="button" aria-pressed={on} disabled={fixed} onClick={() => flipSlot(s)}
            aria-label={`${SIDE[s].label} panel: ${PANEL[p].label}`} title={`${on ? "Hide" : "Show"} ${PANEL[p].label.toLowerCase()} (${keys[p]})`}
            className={cx("fx-toggle flex min-h-12 flex-col items-center justify-center gap-0.5 rounded-[8px] py-1 text-caption font-semibold disabled:opacity-50",
              on ? "bg-primary/14 text-primary" : "text-muted hover:text-ink")}>
            <Icon name={on ? SIDE[s].on : SIDE[s].off} size={19} fill={on} />{SIDE[s].label}
          </button>
        );
      })}
    </div>
  );
}

/** A small picture of the screen: what sits where. */
function SlotMap({ slots, className = "", tiny = false }: { slots: Record<Slot, PanelId | null>; className?: string; tiny?: boolean }) {
  const cell = (slot: Slot, cls: string) => {
    const p = slots[slot];
    if (tiny) return p ? <span key={slot} className={cx("rounded-[3px] bg-primary/45", cls)} /> : null;
    return (
      <div key={`${slot}-${p}`} className={cx("grid min-w-0 place-items-center rounded-[8px] text-caption font-semibold", cls,
        p ? "bg-primary/14 text-primary morph-in" : "border border-dashed border-line-strong text-faint")}>
        {p ? <span className="flex flex-col items-center gap-0.5"><Icon name={PANEL[p].icon} size={18} />{PANEL[p].label.split(" ")[0]}</span> : "Empty"}
      </div>
    );
  };
  if (tiny) return (
    <span aria-hidden className={cx("flex h-10 w-full gap-[3px] rounded-[6px] bg-well p-[3px]", className)}>
      {cell("left", "w-[18%]")}
      <span className="flex flex-1 flex-col gap-[3px]"><span className="flex-1 rounded-[3px] bg-surface" />{cell("bottom", "h-[30%]")}</span>
      {cell("right", "w-[24%]")}
    </span>
  );
  return (
    <div aria-hidden className={cx("grid h-[148px] grid-cols-[84px_1fr_84px] grid-rows-[1fr_48px] gap-1 rounded-[14px] bg-well p-1.5", className)}>
      {cell("left", "row-span-2")}
      <div className="grid place-items-center rounded-[8px] bg-surface text-caption font-medium text-muted">Your page</div>
      {cell("right", "row-span-2")}
      {cell("bottom", "")}
    </div>
  );
}

function PanelMap({ device }: { device: Device }) {
  const { layout, movePanel, presetLayout, resetLayout } = useHeal();
  const keys = panelKeys();
  const panels = (Object.keys(PANEL) as PanelId[]).filter((p) => device === "desktop" || p !== "nav");
  const preset = PRESETS.find((p) => SLOTS.every((s) => p.slots[s] === layout.slots[s]))?.id;
  return (
    <Part title="Panels" action={device === "desktop" && <Button size="sm" variant="ghost" icon="restart_alt" onClick={resetLayout}>Reset</Button>}>
      {device === "desktop" && (
        <>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {PRESETS.map((p) => (
              <button key={p.id} type="button" aria-pressed={preset === p.id} onClick={() => presetLayout(p.id)}
                className={cx("fx-toggle rounded-[12px] border p-1.5 text-caption font-semibold", preset === p.id ? "border-primary bg-primary-soft text-ink" : "border-line text-muted hover:border-line-strong hover:text-ink")}>
                <SlotMap slots={p.slots} tiny /><span className="mt-1.5 block">{p.label}</span>
              </button>
            ))}
          </div>
          <SlotMap slots={layout.slots} />
        </>
      )}
      <ul className="space-y-2">
        {panels.map((p) => {
          const at = slotOf(layout, p);
          return (
            <li key={p} className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
              <span className="flex min-w-[9rem] flex-1 items-center gap-2 font-medium">
                <Icon name={PANEL[p].icon} size={18} className="text-muted" />{PANEL[p].label}{device === "desktop" && <Kbd className="ml-0">{keys[p]}</Kbd>}
              </span>
              <div role="radiogroup" aria-label={`Where ${PANEL[p].label} sits`} className="inline-flex rounded-[10px] bg-well p-0.5">
                {([null, ...SLOTS] as (Slot | null)[]).map((slot) => {
                  const fits = slot === null || PANEL[p].fits.includes(slot);
                  const other = slot && layout.slots[slot] !== p ? layout.slots[slot] : null;
                  const on = at === slot;
                  return (
                    <button key={slot ?? "off"} type="button" role="radio" aria-checked={on} disabled={!fits} onClick={() => movePanel(p, slot)}
                      title={!fits ? `${PANEL[p].label} can’t sit at the bottom` : slot === null ? "Hide" : other ? `Swap with ${PANEL[other].label.toLowerCase()}` : `Put it on the ${slot}`}
                      className={cx("fx-toggle h-8 coarse:h-11 rounded-[8px] px-2.5 text-caption font-semibold disabled:opacity-35",
                        on ? "bg-seg text-ink shadow-[0_1px_3px_rgb(0_0_0/0.12)]" : "text-muted hover:text-ink")}>
                      {slot ? SIDE[slot].label : "Hide"}
                    </button>
                  );
                })}
              </div>
            </li>
          );
        })}
      </ul>
      {device === "desktop" && <p className="text-caption text-muted">Drag the edge of a panel to resize it. Double-click the edge to put it back.</p>}
    </Part>
  );
}

function Part({ title, action, children }: { title: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="rounded-card bg-surface p-4 shadow-card">
      <header className="mb-3 flex min-h-7 items-center justify-between gap-2"><h3 className="text-title font-semibold">{title}</h3>{action}</header>
      <div className="space-y-3">{children}</div>
    </section>
  );
}
function Row({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return <div><p className="mb-1.5 text-body font-medium">{label}{hint && <span className="ml-1.5 text-caption font-normal text-muted">{hint}</span>}</p>{children}</div>;
}

const ACCENTS: { id: Look["accent"]; label: string; from: string; to: string }[] = [
  { id: "aqua", label: "Aqua", from: "#5fcfd6", to: "#086b80" }, { id: "indigo", label: "Indigo", from: "#8d95f5", to: "#4338ca" },
  { id: "violet", label: "Violet", from: "#c08af0", to: "#7430b8" }, { id: "berry", label: "Berry", from: "#ee8fc0", to: "#a3246b" },
  { id: "slate", label: "Slate", from: "#9fb2c5", to: "#3d5166" },
];

export function CustomiseSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { look, set } = useLook();
  const device = useDevice();
  const changed = (Object.keys(DEFAULT_LOOK) as (keyof Look)[]).some((k) => look[k] !== DEFAULT_LOOK[k]);
  return (
    <Sheet open={open} onClose={onClose} title="Customise" subtitle="Only you see these choices, in this browser." width={560}>
      <div className="space-y-4">
        <Part title="Colour" action={changed && <Button size="sm" variant="ghost" icon="restart_alt" onClick={() => set(DEFAULT_LOOK)}>Reset look</Button>}>
          <Row label="Appearance"><ThemeChoice /></Row>
          <Row label="Accent" hint="Warning colours never change">
            <div role="group" aria-label="Accent colour" className="flex flex-wrap gap-1.5">
              {ACCENTS.map((a) => (
                <button key={a.id} type="button" aria-pressed={look.accent === a.id} onClick={() => set({ accent: a.id })}
                  className={cx("fx-toggle flex min-w-[76px] flex-1 flex-col items-center gap-1.5 rounded-[12px] border py-2.5 text-caption font-semibold",
                    look.accent === a.id ? "border-primary bg-primary-soft text-ink" : "border-line text-muted hover:border-line-strong hover:text-ink")}>
                  <span className="grid h-8 w-8 place-items-center rounded-full text-white" style={{ background: `linear-gradient(145deg, ${a.from}, ${a.to} 60%)` }}>
                    {look.accent === a.id && <span className="morph-in grid"><Icon name="check" size={19} /></span>}
                  </span>
                  {a.label}
                </button>
              ))}
            </div>
          </Row>
        </Part>
        {device !== "phone" && <PanelMap device={device} />}
        <Part title="Reading and motion">
          <Row label="Text size">
            <Choice label="Text size" value={look.text} onPick={(text) => set({ text })} options={[{ id: "small", icon: "text_decrease", label: "Small" }, { id: "normal", icon: "match_case", label: "Normal" }, { id: "large", icon: "text_increase", label: "Large" }]} />
          </Row>
          <Row label="Spacing">
            <Choice label="Spacing" value={look.density} onPick={(density) => set({ density })} options={[{ id: "compact", icon: "density_small", label: "Compact" }, { id: "normal", icon: "density_medium", label: "Normal" }, { id: "roomy", icon: "density_large", label: "Roomy" }]} />
          </Row>
          <Row label="Motion">
            <Choice label="Motion" value={look.motion} onPick={(motion) => set({ motion })} options={[{ id: "full", icon: "animation", label: "Lively" }, { id: "calm", icon: "motion_photos_off", label: "Calm" }]} />
          </Row>
        </Part>
        {device !== "phone" && (
          <Part title="Menu">
            {device === "desktop" && <Row label="Width">
              <Choice label="Menu width" value={look.menu} onPick={(menu) => set({ menu })} options={[{ id: "wide", icon: "side_navigation", label: "Icons and names" }, { id: "slim", icon: "thumbnail_bar", label: "Icons only" }]} />
            </Row>}
            <Row label="Icons">
              <Choice label="Menu icons" value={look.icons} onPick={(icons) => set({ icons })} options={[{ id: "colour", icon: "palette", label: "Colour" }, { id: "plain", icon: "invert_colors_off", label: "Plain" }]} />
            </Row>
          </Part>
        )}
      </div>
    </Sheet>
  );
}
