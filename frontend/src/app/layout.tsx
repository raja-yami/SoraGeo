// Root layout Next.js App Router untuk dashboard Sora (SoraGeo).
import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "Sora (SoraGeo)",
  description: "Platform web geospasial koperasi hortikultura berbasis agentic AI.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="id">
      <body>{children}</body>
    </html>
  );
}
