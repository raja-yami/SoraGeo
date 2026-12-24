// Portal respon pembeli berdasarkan runId (mengirim webhook ke backend FastAPI).
interface BuyerReplyPageProps {
  params: Promise<{ runId: string }>;
}

export default async function BuyerReplyPage({ params }: BuyerReplyPageProps) {
  const { runId } = await params;

  return (
    <main>
      <h1>Portal Respon Pembeli</h1>
      <p>Run ID: {runId}</p>
      <p>TODO: Tambahkan form konfirmasi/negosiasi yang memanggil POST /api/webhooks/buyer-reply.</p>
    </main>
  );
}
