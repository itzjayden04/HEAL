import type { Metadata } from "next";
import "@fontsource-variable/inter";
import "@fontsource-variable/bricolage-grotesque";
import "material-symbols/outlined.css";
import "./globals.css";
import { THEME_SCRIPT } from "@/lib/theme";
import { Toaster } from "@/lib/toast";
import { Ripples } from "@/components/motion";

export const metadata: Metadata = {
  title: "HEAL",
  description: "Hospital coordination layer: every role sees its own workspace, agents route the paperwork.",
};

export const viewport = { themeColor: [{ media: "(prefers-color-scheme: dark)", color: "#12352d" }, { color: "#135247" }] };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} /></head>
      <body className="font-sans">{children}<Toaster /><Ripples /></body>
    </html>
  );
}
