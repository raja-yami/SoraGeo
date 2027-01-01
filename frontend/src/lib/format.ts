// Format angka dan tanggal Indonesia. Zona waktu dipaku ke WIB supaya tenggat
// yang dibaca pembeli tidak bergantung pada pengaturan perangkatnya.
const TIME_ZONE = "Asia/Jakarta";
export const DAY_MS = 86_400_000;

// Python round() chooses the even integer at an exact half.
export function roundIdr(value: number): number {
  const lower = Math.floor(value);
  return value - lower === 0.5 && lower % 2 === 0 ? lower : Math.round(value);
}

export function formatRupiah(amount: number): string {
  return `Rp${roundIdr(amount).toLocaleString("id-ID")}`;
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

// "11 Jan", untuk tempat sempit seperti grafik.
export function formatShortDate(iso: string): string {
  return new Date(iso).toLocaleDateString("id-ID", {
    day: "numeric",
    month: "short",
    timeZone: TIME_ZONE,
  });
}

// Selisih hari kalender dari hari ini (WIB). Negatif berarti sudah lewat.
export function daysUntil(isoDate: string): number {
  const today = new Date().toLocaleDateString("en-CA", { timeZone: TIME_ZONE });
  return Math.round(
    (Date.parse(isoDate.slice(0, 10)) - Date.parse(today)) / DAY_MS,
  );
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
