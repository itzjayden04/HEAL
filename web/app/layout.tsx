import type { Metadata } from "next";
import "@fontsource-variable/inter";
import "material-symbols/outlined.css";
import "./globals.css";

export const metadata: Metadata = {
  title: "HEAL",
  description: "Role-based, multi-agent hospital operating layer (demo, synthetic data)",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="font-sans">{children}</body>
    </html>
  );
}
