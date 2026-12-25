import type { Metadata } from "next";
import "@fontsource-variable/inter";
import "material-symbols/outlined.css";
import "./globals.css";
import { LOOK_SCRIPT, THEME_SCRIPT } from "@/lib/theme";
import { Toaster } from "@/lib/toast";
import { Ripples } from "@/components/motion";

export const metadata: Metadata = {
  title: "HEAL",
  description: "Hospital coordination layer: every role sees its own workspace, agents route the paperwork.",
};

export const viewport = { themeColor: [{ media: "(prefers-color-scheme: dark)", color: "#0f2c38" }, { color: "#b5e6e6" }] };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT + ";" + LOOK_SCRIPT }} /></head>
      <body className="font-sans">{children}<Toaster /><Ripples /></body>
    </html>
  );
}
