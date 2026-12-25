// Portal pembeli. Token di URL adalah satu-satunya kunci, jadi halaman ini tidak boleh
// masuk mesin pencari dan alamatnya tidak boleh ikut terkirim sebagai referrer.
import type { Metadata } from "next";
import { BuyerReplyPortal } from "../../../components/BuyerReplyPortal";

export const metadata: Metadata = {
  title: "Penawaran untuk pembeli | Sora",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

interface BuyerReplyPageProps {
  params: Promise<{ token: string }>;
}

export default async function BuyerReplyPage({ params }: BuyerReplyPageProps) {
  const { token } = await params;

  return (
    <main className="mx-auto min-h-dvh max-w-md px-5 py-8 text-slate-900">
      <BuyerReplyPortal token={token} />
      <footer className="mt-10 text-sm text-slate-600">
        Simulasi untuk Tech League 2026. Permintaan, harga, dan kontak pembeli
        bukan data transaksi asli.
      </footer>
    </main>
  );
}
