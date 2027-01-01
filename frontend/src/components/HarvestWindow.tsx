// Kalender jendela panen: seberapa lebar tanggal panen bisa meleset dibanding batas aman.
// Skalanya sama untuk semua petak, jadi petak yang meragukan langsung terlihat lebih lebar.
import { validHarvestDate } from "../lib/decision";
import { DAY_MS, daysUntil, formatDate, formatDecimal } from "../lib/format";
import type { ForecastData } from "../types/contract";

// Sama dengan ambang guardrail di backend. Ubah keduanya bersamaan.
const SAFE_WINDOW_DAYS = 3;
const MIN_DAYS_EACH_SIDE = 8;
// Pembeli punya waktu 72 jam untuk membalas (OFFER_TTL_HOURS di backend).
const REPLY_DAYS = 3;

interface HarvestWindowProps {
  forecast: ForecastData;
  showTimingNote?: boolean;
}

export function HarvestWindow({
  forecast,
  showTimingNote = true,
}: HarvestWindowProps) {
  if (!validHarvestDate(forecast.harvest_date)) {
    return <p>Tanggal panen belum diketahui.</p>;
  }
  const margin = forecast.harvest_window_days;
  if (!Number.isFinite(margin) || margin < 0) return <p>Rentang panen belum diketahui.</p>;
  const side = Math.max(MIN_DAYS_EACH_SIDE, Math.ceil(margin) + 1);
  const dayCount = side * 2 + 1;
  const center = Date.parse(`${forecast.harvest_date.slice(0, 10)}T00:00:00Z`);
  const days = Array.from(
    { length: dayCount },
    (_, index) => new Date(center + (index - side) * DAY_MS),
  );

  // Kotaknya tetap satu per hari. Kalau terlalu sempit, hanya sebagian angka yang ditulis,
  // dihitung dari hari panen supaya tanggal itu selalu tampil.
  const labelEvery = Math.ceil(dayCount / 23);
  const labelVisibility = (offset: number) => {
    if (offset % labelEvery !== 0) return "invisible";
    if (offset % (labelEvery * 2) === 0) return "";
    return dayCount > 19 ? "max-sm:invisible" : "max-[22rem]:invisible";
  };

  // Satu kotak mewakili satu hari penuh, jadi rentang n hari menutup n hari di kedua sisi
  // ditambah hari panennya sendiri.
  const span = (daysEachSide: number) => ({
    left: `${((side - daysEachSide) / dayCount) * 100}%`,
    width: `${((daysEachSide * 2 + 1) / dayCount) * 100}%`,
  });

  return (
    <figure>
      <figcaption>
        <span className="block text-2xl font-semibold">
          {formatDate(forecast.harvest_date)}
        </span>
        <span className="text-slate-700">
          Perkiraan panen, bisa meleset {formatDecimal(margin)} hari lebih cepat
          atau lebih lambat
        </span>
      </figcaption>
      {showTimingNote && forecast.is_reliable && (
        <TimingNote daysLeft={daysUntil(forecast.harvest_date)} />
      )}

      <div aria-hidden="true" className="mt-4">
        <div className="relative h-11">
          <div
            className={`absolute inset-y-0 animate-band rounded-sm motion-reduce:animate-none ${
              forecast.is_reliable ? "bg-emerald-200" : "bg-red-200"
            }`}
            style={span(margin)}
          />
          <div
            className="absolute inset-y-0 border-x-2 border-dashed border-slate-700"
            style={span(SAFE_WINDOW_DAYS)}
          />
          <ol
            className="relative grid h-full items-center text-center text-xs tabular-nums"
            style={{ gridTemplateColumns: `repeat(${dayCount}, minmax(0, 1fr))` }}
          >
            {days.map((day, index) => (
              <li
                key={day.toISOString()}
                className={
                  index === side
                    ? "rounded-sm bg-slate-900 py-1 font-bold text-white"
                    : `text-slate-800 ${labelVisibility(index - side)}`
                }
              >
                {day.getUTCDate()}
              </li>
            ))}
          </ol>
        </div>
        <div className="mt-1.5 flex flex-wrap gap-x-5 gap-y-1 text-sm text-slate-700">
          <span className="flex items-center gap-2">
            <span
              className={`h-3 w-5 rounded-sm ${forecast.is_reliable ? "bg-emerald-200" : "bg-red-200"}`}
            />
            Rentang perkiraan
          </span>
          <span className="flex items-center gap-2">
            <span className="h-3 w-5 border-x-2 border-dashed border-slate-700" />
            Batas aman {SAFE_WINDOW_DAYS} hari
          </span>
        </div>
      </div>
    </figure>
  );
}

function TimingNote({ daysLeft }: { daysLeft: number }) {
  if (daysLeft >= REPLY_DAYS) return null;
  return (
    <p className="mt-3 rounded-md bg-amber-50 px-3 py-2.5 text-amber-900">
      {daysLeft < 0
        ? `Perkiraan tanggal panen ini sudah lewat ${-daysLeft} hari. Agen akan memeriksa kembali tanggal sebelum mengirim penawaran.`
        : `Panennya ${daysLeft === 0 ? "hari ini" : `tinggal ${daysLeft} hari lagi`}, sedangkan pembeli diberi waktu ${REPLY_DAYS} hari untuk membalas.`}
    </p>
  );
}
