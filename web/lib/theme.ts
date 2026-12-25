// Light, dark or follow the system. Light until the person picks otherwise; their pick is stored per browser; applied before paint by the script in layout.tsx.
export type ThemePref = "light" | "dark" | "system";
export const THEME_KEY = "heal.theme";

export function readTheme(): ThemePref {
  try { return (localStorage.getItem(THEME_KEY) as ThemePref) || "light"; } catch { return "light"; }
}

export function applyTheme(pref: ThemePref) {
  const dark = pref === "dark" || (pref === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  try { localStorage.setItem(THEME_KEY, pref); } catch {}
}

/** The same switch, spreading out in a circle from where the person pressed. Falls back to an instant switch. */
export function revealTheme(pref: ThemePref, x: number, y: number) {
  const doc = document as Document & { startViewTransition?: (fn: () => void) => { ready: Promise<void> } };
  const calm = document.documentElement.dataset.motion === "calm" || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (!doc.startViewTransition || calm) { applyTheme(pref); return; }
  const before = document.documentElement.dataset.theme;
  const move = doc.startViewTransition(() => applyTheme(pref));
  move.ready.then(() => {
    if (document.documentElement.dataset.theme === before) return;
    const r = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
    document.documentElement.animate({ clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${r}px at ${x}px ${y}px)`] },
      { duration: 480, easing: "cubic-bezier(0.32, 0.72, 0, 1)", pseudoElement: "::view-transition-new(root)" });
  }).catch(() => {}); // a skipped transition has already switched the theme
}

/** The choices under Customise (lib/prefs.ts) are saved here and put on <html> before the first paint. */
export const LOOK_KEY = "heal.look";
export const LOOK_SCRIPT = `try{var l=JSON.parse(localStorage.getItem("${LOOK_KEY}")||"{}")||{};["accent","text","density","motion","menu","icons"].forEach(function(k){if(l[k])document.documentElement.dataset[k]=String(l[k])})}catch(e){}`;

export const THEME_SCRIPT = `try{var p=localStorage.getItem("${THEME_KEY}")||"light";var d=p==="dark"||(p==="system"&&matchMedia("(prefers-color-scheme: dark)").matches);document.documentElement.dataset.theme=d?"dark":"light"}catch(e){}`;
