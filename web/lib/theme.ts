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

export const THEME_SCRIPT = `try{var p=localStorage.getItem("${THEME_KEY}")||"light";var d=p==="dark"||(p==="system"&&matchMedia("(prefers-color-scheme: dark)").matches);document.documentElement.dataset.theme=d?"dark":"light"}catch(e){}`;
