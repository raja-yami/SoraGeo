// Dashboard utama. Id run disimpan di URL supaya progres tidak hilang saat halaman dimuat ulang.
import { Dashboard } from "../components/Dashboard";

interface DashboardPageProps {
  searchParams: Promise<{ run?: string | string[] }>;
}

export default async function DashboardPage({
  searchParams,
}: DashboardPageProps) {
  const { run } = await searchParams;
  return <Dashboard initialRunId={typeof run === "string" ? run : null} />;
}
