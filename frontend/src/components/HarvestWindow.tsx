// Kalender jendela panen: seberapa lebar tanggal panen bisa meleset dibanding batas aman.
// Skalanya sama untuk semua petak, jadi petak yang meragukan langsung terlihat lebih lebar.
import { formatDate, formatDecimal } from "../lib/format";
import type { ForecastData } from "../types/contract";

// Sama dengan ambang guardrail di backend. Ubah keduanya bersamaan.
const SAFE_WINDOW_DAYS = 3;
const MIN_DAYS_EACH_SIDE = 8;
const DAY_MS = 86_400_000;

export function HarvestWindow({ forecast }: { forecast: ForecastData }) {
  const margin = forecast.harvest_window_days;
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
