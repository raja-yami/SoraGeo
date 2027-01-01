// Akhir sebuah run: ditahan karena data meragukan, selesai, atau dibatalkan.
import { validHarvestDate } from "../lib/decision";
import { CheckCircleIcon, WarningIcon } from "@phosphor-icons/react/ssr";
import { formatDateTime, formatKg, formatRupiah } from "../lib/format";
import type {
  FinalOrder,
  ForecastData,
  UncertaintyAlert,
} from "../types/contract";
import { HarvestWindow } from "./HarvestWindow";
import { NdviChart } from "./NdviChart";
import { Note, NoteRow, NoteTotal } from "./ui";

interface RejectedOutcomeProps {
  forecast: ForecastData | null;
  alert: UncertaintyAlert;
}

export function RejectedOutcome({ forecast, alert }: RejectedOutcomeProps) {
  return (
    <section aria-labelledby="outcome-title">
      <WarningIcon
        aria-hidden="true"
        weight="fill"
        className="size-9 text-red-700"
      />
      <h2 id="outcome-title" className="mt-2 text-2xl font-semibold">
        Penawaran ditahan, cek petak dulu
      </h2>
      {forecast && (
        <p className="mt-1 text-slate-700">
          {forecast.plot_name},{" "}
          <span className="whitespace-nowrap">{forecast.plot_code}</span>
        </p>
      )}
      <p className="mt-4">{alert.reason}</p>
      <p className="mt-2 text-slate-700">
        Tidak ada pembeli yang dihubungi untuk petak ini.
      </p>
      {forecast && (
        <div className="mt-6 space-y-6">
          {/* Alasan di atas sudah menyebut tanggal yang lewat, jadi catatannya tidak diulang. */}
          <HarvestWindow forecast={forecast} showTimingNote={false} />
          {validHarvestDate(forecast.harvest_date) && forecast.plot_code && (
            <NdviChart
              plotCode={forecast.plot_code}
              expectedHarvestDate={forecast.harvest_date}
            />
          )}
        </div>
      )}

      <h3 className="mt-7 text-lg font-semibold">
        Yang perlu dicek di lapangan
      </h3>
      <ul className="mt-2 list-disc space-y-1.5 pl-5 marker:text-slate-500">
        {alert.checklist.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
      <p className="mt-4">
        Nomor tiket{" "}
        <strong className="font-semibold whitespace-nowrap">
          {alert.ticket_code}
        </strong>
      </p>
    </section>
  );
}

export function CompletedOutcome({ order }: { order: FinalOrder }) {
  return (
    <section aria-labelledby="outcome-title">
      <CheckCircleIcon
        aria-hidden="true"
        weight="fill"
        className="size-9 text-emerald-700"
      />
      <h2 id="outcome-title" className="mt-2 text-2xl font-semibold">
        Pesanan terkunci
      </h2>
      <p className="mt-1 text-slate-700">
        {order.order_code}, {order.items.length} pembeli, dikunci {formatDateTime(order.locked_at)}
      </p>
      <div className="mt-5">
        <Note>
          {order.items.map((item) => (
            <NoteRow
              key={item.buyer_id}
              label={`${item.buyer_name}, ${formatKg(item.agreed_kg)} × ${formatRupiah(item.agreed_price_per_kg)}`}
              value={formatRupiah(item.agreed_kg * item.agreed_price_per_kg)}
            />
          ))}
          <NoteRow label="Jumlah" value={formatKg(order.total_volume_kg)} />
          <NoteTotal
            label="Nilai pesanan"
            value={formatRupiah(order.total_value_idr)}
          />
        </Note>
      </div>
    </section>
  );
}

export function CancelledOutcome() {
  return (
    <section aria-labelledby="outcome-title">
      <h2 id="outcome-title" className="text-2xl font-semibold">
        Penjualan dibatalkan
      </h2>
      <p className="mt-2 text-slate-700">
        Tidak ada pesanan yang dibuat. Kamu bisa menjalankan agen lagi untuk
        petak yang sama atau petak lain.
      </p>
    </section>
  );
}
