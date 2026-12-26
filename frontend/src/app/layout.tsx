// Root layout Next.js App Router untuk dashboard Sora (SoraGeo).
import "@fontsource-variable/red-hat-text";
import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "Sora, penjualan panen bawang merah Brebes",
  description:
    "Perkirakan tanggal panen bawang merah, pilih pembeli, lalu setujui penawarannya sebelum dikirim.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="id">
      <body>{children}</body>
    </html>
  );
}
