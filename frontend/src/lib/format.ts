// Format angka dan tanggal Indonesia. Zona waktu dipaku ke WIB supaya tenggat
// yang dibaca pembeli tidak bergantung pada pengaturan perangkatnya.
const TIME_ZONE = "Asia/Jakarta";

export function formatRupiah(amount: number): string {
  return `Rp${Math.round(amount).toLocaleString("id-ID")}`;
}

export function formatKg(kg: number): string {
  return `${kg.toLocaleString("id-ID", { maximumFractionDigits: 2 })} kg`;
}

export function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString("id-ID", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: TIME_ZONE,
  });
}

export function formatDateTime(iso: string): string {
  const time = new Date(iso).toLocaleTimeString("id-ID", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: TIME_ZONE,
  });
  return `${formatDate(iso)} pukul ${time} WIB`;
}

// "bawang_merah" menjadi "bawang merah".
export function formatCommodity(code: string): string {
  return code.replaceAll("_", " ");
}

export function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString("id-ID", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    timeZone: TIME_ZONE,
  });
}

export function formatDecimal(value: number, maximumFractionDigits = 1): string {
  return value.toLocaleString("id-ID", { maximumFractionDigits });
}
