"use client";

// Gate 1: pengurus memeriksa perkiraan dan alokasi. Belum ada yang terkirim di tahap ini.
import { validHarvestDate } from "../lib/decision";
import { useState } from "react";
import { daysUntil, formatDecimal, formatKg, formatRupiah, roundIdr } from "../lib/format";
import { BUYER_TYPE } from "../lib/map-legend";
import type {
  AgentRunResponse,
  AllocationItem,
  ApproveGate1Request,
  BuyerFeatureCollection,
} from "../types/contract";
import { HarvestWindow } from "./HarvestWindow";
import { NdviChart } from "./NdviChart";
import {
  ActionBar,
  ConfirmAction,
  ErrorNote,
  NumberField,
  useNumberErrors,
  Note,
  NoteRow,
  NoteTotal,
  primaryButton,
  textInput,
} from "./ui";

const NOTE_MAX_LENGTH = 300;

interface ApprovalGate1Props {
  run: AgentRunResponse;
  buyers: BuyerFeatureCollection;
  busy: boolean;
  checking?: boolean;
  onDecide: (payload: ApproveGate1Request) => void;
  onFocusBuyer: (buyerId: string | null) => void;
}

export function ApprovalGate1({
  run,
  buyers,
  busy,
  checking,
  onDecide,
  onFocusBuyer,
}: ApprovalGate1Props) {
  const forecast = run.forecast ?? null;
  const days = forecast && validHarvestDate(forecast.harvest_date) ? daysUntil(forecast.harvest_date) : NaN;
  const hold = !Number.isFinite(days) || days < 0 ||
    !Number.isFinite(forecast?.harvest_window_days) || (forecast?.harvest_window_days ?? -1) < 0;
  const route = run.route_geojson?.features[0]?.properties;
  const { errors, setInvalid, hasErrors } = useNumberErrors();
  const [items, setItems] = useState<AllocationItem[]>(run.allocations);
  const [note, setNote] = useState("");
  const [cancelling, setCancelling] = useState(false);

  // Jumlah 0 mengeluarkan pembeli dari penawaran, sesuai kontrak API.
  const offered = items.filter((item) => item.allocated_kg > 0);
  // Dibulatkan ke dua desimal supaya sisa pembulatan komputer tidak terbaca sebagai kelebihan.
  const totalKg =
    Math.round(sum(items.map((item) => item.allocated_kg)) * 100) / 100;
  const totalValue = sum(
    items.map((item) => item.allocated_kg * item.offer_price_per_kg),
  );
  const totalLogistics = sum(items.map((item) => item.est_logistics_cost));
  const hasVolume = forecast !== null && Number.isFinite(forecast.volume_kg);
  const overVolume = hasVolume && totalKg > forecast.volume_kg;
  const capacity = run.logistics_params?.capacity_kg;
  const overCapacity = capacity != null && totalKg > capacity;
  const knownCosts = items.every(item => Number.isFinite(item.est_logistics_cost));
  const net = sum(items.map(item => item.est_net_margin));
  const invalid =
    overCapacity ||
    hasErrors ||
    overVolume ||
    offered.length === 0 ||
    offered.some((item) => item.allocated_kg < 1 || item.offer_price_per_kg < 1);

  function edit(buyerId: string, change: Partial<AllocationItem>) {
    setItems((current) =>
      current.map((item, index) => {
        if (item.buyer_id !== buyerId) return item;
        const edited = { ...item, ...change };
        const rates = run.logistics_params;
        const kg = edited.allocated_kg;
        const original = run.allocations[index];
        if (kg === original.allocated_kg && edited.offer_price_per_kg === original.offer_price_per_kg) {
          return original;
        }
        // An older API exposes only rounded totals, never infer a tariff from them.
        const cost = kg === 0 ? 0 : rates
          ? kg * (rates.handling_cost_per_kg + rates.freight_cost_per_kg_km * edited.distance_km)
          : NaN;
        return {
          ...edited,
          est_logistics_cost: roundIdr(cost),
          est_net_margin: roundIdr(kg * edited.offer_price_per_kg - cost),
        };
      }),
    );
  }

  function approve() {
    if (invalid) return;
    const edited = items.filter((item, index) => {
      const original = run.allocations[index];
      return (
        item.allocated_kg !== original.allocated_kg ||
        item.offer_price_per_kg !== original.offer_price_per_kg
      );
    });
    onDecide({
      decision: "approve",
      ...(note.trim() && { admin_note: note.trim() }),
      ...(edited.length > 0 && {
        edited_allocations: edited.map(
          ({ buyer_id, allocated_kg, offer_price_per_kg }) => ({
            buyer_id,
            allocated_kg,
            offer_price_per_kg,
          }),
        ),
      }),
    });
  }

  return (
    <section aria-labelledby="gate-1-title">
      <h2 id="gate-1-title" className="text-2xl font-semibold">
        Periksa penawaran
      </h2>
      {forecast && (
        <>
          <p className="mt-1 text-slate-700">
            {forecast.plot_name},{" "}
            <span className="whitespace-nowrap">{forecast.plot_code}</span>
          </p>
          <div className="mt-5 space-y-6">
            <HarvestWindow forecast={forecast} />
            {validHarvestDate(forecast.harvest_date) && forecast.plot_code && (
              <NdviChart
                plotCode={forecast.plot_code}
                expectedHarvestDate={forecast.harvest_date}
              />
            )}
          </div>
          <p className="mt-4 text-slate-700">
            {hasVolume ? (
              <>
                Hasil panen sekitar{" "}
                <strong className="font-semibold text-slate-900">
                  {formatKg(forecast.volume_kg)}
                </strong>
                {Number.isFinite(forecast.volume_ci_low_kg) && Number.isFinite(forecast.volume_ci_high_kg) &&
                  `, paling sedikit ${formatKg(forecast.volume_ci_low_kg)} dan paling banyak ${formatKg(forecast.volume_ci_high_kg)}`}.
              </>
            ) : "Volume panen belum diketahui."}
          </p>
        </>
      )}

      <h3 className="mt-8 text-lg font-semibold">
        {items.length > 0
          ? `Dijual ke ${offered.length} pembeli`
          : "Belum ada pembeli yang cocok"}
      </h3>
      {items.length === 0 && (
        <p className="mt-1 text-slate-700">
          Agen tidak menemukan pembeli yang menguntungkan. Batalkan, lalu coba
          petak atau tujuan lain.
        </p>
      )}
      {route && (
        <p className="mt-1 text-slate-700">
          Rute kirim {formatDecimal(route.total_distance_km)} km, sekitar{" "}
          {Math.round(route.est_duration_min)} menit.
        </p>
      )}
      {items.length > 0 && (
        <>
          <ul className="mt-3 divide-y divide-slate-300 border-y border-slate-300">
            {items.map((item) => (
              <AllocationRow
                key={item.buyer_id}
                item={item}
                invalidDraft={errors[`kg-${item.buyer_id}`] || errors[`price-${item.buyer_id}`]}
                setInvalid={setInvalid}
                maxPrice={maxPriceOf(buyers, item.buyer_id)}
                onEdit={(change) => edit(item.buyer_id, change)}
                onFocusChange={(focused) =>
                  onFocusBuyer(focused ? item.buyer_id : null)
                }
              />
            ))}
          </ul>

          <div className="mt-6">
            <Note>
              <NoteRow
                label="Jumlah ditawarkan"
                value={
                  hasVolume
                    ? `${formatKg(totalKg)} dari ${formatKg(forecast.volume_kg)}`
                    : formatKg(totalKg)
                }
              />
              <NoteRow label="Nilai penawaran" value={formatRupiah(totalValue)} />
              <NoteRow
                label="Perkiraan ongkos kirim"
                value={knownCosts ? formatRupiah(totalLogistics) : "Belum tersedia"}
              />
              <NoteTotal
                label="Estimasi setelah ongkos kirim"
                value={Number.isFinite(net) ? formatRupiah(net) : "Belum tersedia"}
              />
            </Note>
          </div>

          {overCapacity && (
            <ErrorNote>Kapasitas armada {formatKg(capacity)}. Kurangi alokasi {formatKg(totalKg - capacity)}.</ErrorNote>
          )}
          {overVolume && forecast && (
            <div className="mt-4">
              <ErrorNote>
                Jumlah yang ditawarkan melebihi perkiraan hasil panen. Kurangi{" "}
                {formatKg(totalKg - forecast.volume_kg)}.
              </ErrorNote>
            </div>
          )}
          {!overVolume && forecast && Number.isFinite(forecast.volume_ci_low_kg) && totalKg > forecast.volume_ci_low_kg && (
            <p className="mt-4 rounded-md bg-amber-50 px-3 py-2.5 text-amber-900">
              Kalau hasil panen jatuh di perkiraan terendah, stok kurang{" "}
              {formatKg(totalKg - forecast.volume_ci_low_kg)}.
            </p>
          )}

          <label htmlFor="gate-1-note" className="mt-5 block font-medium">
            Catatan internal (opsional)
          </label>
          <textarea
            id="gate-1-note"
            rows={2}
            maxLength={NOTE_MAX_LENGTH}
            value={note}
            onChange={(event) => setNote(event.target.value)}
            className={`${textInput} mt-1.5`}
          />
        </>
      )}

      {hold && (
        <p role="status" className="mt-3 text-amber-900">
          Tanggal panen sudah lewat atau data waktunya belum lengkap. Agen akan memeriksa
          ulang dan menahan penawaran jika waktu jual tidak valid.
        </p>
      )}
      <ActionBar>
        {!cancelling && items.length > 0 && (
          <button
            type="button"
            onClick={approve}
            disabled={busy || invalid}
            className={primaryButton}
          >
            {checking ? "Memeriksa status..." : busy ? "Mengirim…" : hold ? "Setujui untuk diperiksa ulang" : `Kirim ke ${offered.length} pembeli`}
          </button>
        )}
        <ConfirmAction
          open={cancelling}
          onOpenChange={setCancelling}
          trigger="Batalkan"
          question="Penjualan ini akan dihentikan dan tidak ada penawaran yang dikirim."
          confirm="Hentikan penjualan"
          dismiss="Kembali memeriksa"
          busy={busy}
          onConfirm={() => onDecide({ decision: "reject" })}
        />
      </ActionBar>
    </section>
  );
}

interface AllocationRowProps {
  invalidDraft: boolean;
  setInvalid: (id: string, invalid: boolean) => void;
  item: AllocationItem;
  maxPrice: number | null;
  onEdit: (change: Partial<AllocationItem>) => void;
  onFocusChange: (focused: boolean) => void;
}

function AllocationRow({
  invalidDraft,
  setInvalid,
  item,
  maxPrice,
  onEdit,
  onFocusChange,
}: AllocationRowProps) {
  const [editing, setEditing] = useState(false);
  const skipped = item.allocated_kg === 0;
  const tooExpensive = maxPrice !== null && item.offer_price_per_kg > maxPrice;
  const kgError =
    !skipped && item.allocated_kg < 1 ? "Isi minimal 1 kg." : null;
  const priceError =
    !skipped && item.offer_price_per_kg < 1 ? "Isi harga per kg." : null;
  // Isian yang salah tidak boleh tersembunyi, karena tombol kirim ikut mati.
  const open = invalidDraft || editing || kgError !== null || priceError !== null;
  const fieldsId = `edit-${item.buyer_id}`;
  return (
    <li
      className="py-3.5"
      onMouseEnter={() => onFocusChange(true)}
      onMouseLeave={() => onFocusChange(false)}
      onFocus={() => onFocusChange(true)}
      onBlur={() => onFocusChange(false)}
    >
      <div className="flex items-start justify-between gap-4">
        <p className="flex gap-2.5 font-medium">
          <span
            aria-hidden="true"
            className="mt-1.5 size-3 shrink-0 rounded-full"
            style={{ backgroundColor: BUYER_TYPE[item.buyer_type].color }}
          />
          {item.buyer_name}
        </p>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={fieldsId}
          onClick={() => setEditing(!open)}
          className="-my-2.5 min-h-11 shrink-0 font-medium text-bawang-700 underline underline-offset-4 hover:text-bawang-800"
        >
          {open ? "Selesai" : "Ubah"}
          <span className="sr-only"> penawaran {item.buyer_name}</span>
        </button>
      </div>
      <p className="mt-0.5 pl-5.5 tabular-nums">
        {skipped
          ? "Dilewati, tidak dikirimi penawaran"
          : `${formatKg(item.allocated_kg)}, ${formatRupiah(item.offer_price_per_kg)} per kg`}
      </p>
      <p className="pl-5.5 text-sm text-slate-700">
        {BUYER_TYPE[item.buyer_type].label}, {formatDecimal(item.distance_km)}{" "}
        km
        {!skipped && Number.isFinite(item.est_logistics_cost) && `, estimasi ongkos kirim ${formatRupiah(item.est_logistics_cost)}`}
      </p>
      {tooExpensive && !open && (
        <p className="pl-5.5 text-sm text-amber-900">
          Harganya di atas batas tertinggi pembeli ini.
        </p>
      )}
      <div
        id={fieldsId}
        hidden={!open}
        className="mt-3 grid grid-cols-2 gap-4 pl-5.5 [&[hidden]]:hidden"
      >
        <NumberField
          setInvalid={setInvalid}
          id={`kg-${item.buyer_id}`}
          label="Jumlah (kg)"
          value={item.allocated_kg}
          decimals={2}
          onChange={(allocated_kg) => onEdit({ allocated_kg })}
          error={kgError}
          hint={skipped ? "Jumlah nol, jadi pembeli ini dilewati." : null}
        />
        <NumberField
          setInvalid={setInvalid}
          id={`price-${item.buyer_id}`}
          label="Harga per kg (Rp)"
          value={item.offer_price_per_kg}
          onChange={(offer_price_per_kg) => onEdit({ offer_price_per_kg })}
          error={priceError}
          hint={
            tooExpensive
              ? `Di atas harga tertinggi pembeli ini, ${formatRupiah(maxPrice)}.`
              : null
          }
        />
      </div>
    </li>
  );
}

function maxPriceOf(
  buyers: BuyerFeatureCollection,
  buyerId: string,
): number | null {
  const buyer = buyers.features.find(
    ({ properties }) => properties.id === buyerId,
  );
  return buyer?.properties.max_price_per_kg ?? null;
}

function sum(values: number[]): number {
  return values.reduce((total, value) => total + value, 0);
}
