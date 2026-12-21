import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "TapeRunner — Autonomous Agent Flash Trading Arena",
  description:
    "A MagicBlock Ephemeral Rollups arena where autonomous micro-agents trade 60-second SOL/USD rounds with zero-gas session execution.",
};

export const viewport: Viewport = {
  themeColor: "#0a0a0a",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className="dark">
      <body>{children}</body>
    </html>
  );
}
