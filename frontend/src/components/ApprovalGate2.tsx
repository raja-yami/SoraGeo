"use client";

// Gate 2: pengurus membandingkan balasan dengan penawaran, lalu mengunci pesanan.
import { useState } from "react";
import { formatKg, formatRupiah } from "../lib/format";
import type {
  AgentRunResponse,
  ApproveGate2Request,
  BuyerReplyItem,
} from "../types/contract";
import {
  ActionBar,
  ConfirmAction,
  Note,
  NoteRow,
  NoteTotal,
  primaryButton,
} from "./ui";

interface ApprovalGate2Props {
  run: AgentRunResponse;
  busy: boolean;
  checking?: boolean;
  onDecide: (payload: ApproveGate2Request) => void;
}

export function ApprovalGate2({ run, busy, checking, onDecide }: ApprovalGate2Props) {
  const [excluded, setExcluded] = useState<string[]>([]);
  const [cancelling, setCancelling] = useState(false);

  const buyingReplies = run.buyer_replies.filter(
    (reply) => reply.action !== "decline",
  );
  const included = buyingReplies.filter(
    (reply) => !excluded.includes(reply.buyer_id),
  );
  const totalKg = included.reduce((sum, reply) => sum + reply.agreed_kg, 0);
  const totalValue = included.reduce(
    (sum, reply) => sum + reply.agreed_kg * reply.agreed_price_per_kg,
    0,
  );
  const silentCount = run.allocations.length - run.buyer_replies.length;

  function toggle(buyerId: string) {
    setExcluded((current) =>
      current.includes(buyerId)
        ? current.filter((id) => id !== buyerId)
        : [...current, buyerId],
    );
  }

  return (
    <section aria-labelledby="gate-2-title">
      <h2 id="gate-2-title" className="text-2xl font-semibold">
        Kunci pesanan
      </h2>
      <p className="mt-1 text-slate-700">
        {buyingReplies.length > 0
          ? "Hapus centang pembeli yang tawarannya tidak kamu terima."
          : "Tidak ada pembeli yang menerima penawaran ini."}
      </p>

      <ul className="mt-5 divide-y divide-slate-300 border-y border-slate-300">
        {run.buyer_replies.map((reply) => (
          <ReplyRow
            key={reply.buyer_id}
            run={run}
            reply={reply}
            checked={!excluded.includes(reply.buyer_id)}
            onToggle={() => toggle(reply.buyer_id)}
          />
        ))}
      </ul>
      {silentCount > 0 && (
        <p className="mt-3 text-sm text-slate-700">
          {silentCount} pembeli belum memiliki balasan tercatat.
        </p>
      )}

      {buyingReplies.length > 0 && (
        <div className="mt-6">
          <Note>
            <NoteRow label="Pembeli" value={String(included.length)} />
            <NoteRow label="Jumlah" value={formatKg(totalKg)} />
            <NoteTotal label="Estimasi nilai pesanan" value={formatRupiah(totalValue)} />
          </Note>
        </div>
      )}

      <ActionBar>
        {!cancelling && buyingReplies.length > 0 && (
          <button
            type="button"
            onClick={() =>
              onDecide({
                decision: "confirm_order",
                ...(excluded.length > 0 && { excluded_buyer_ids: excluded }),
              })
            }
            disabled={busy || included.length === 0}
            className={primaryButton}
          >
            {checking ? "Memeriksa status..." : busy ? "Mengunci…" : `Kunci pesanan ${formatKg(totalKg)}`}
          </button>
        )}
        <ConfirmAction
          open={cancelling}
          onOpenChange={setCancelling}
          trigger="Batalkan"
          question="Semua balasan pembeli akan diabaikan dan tidak ada pesanan yang dibuat."
          confirm="Hentikan penjualan"
          dismiss="Kembali memeriksa"
          busy={busy}
          onConfirm={() => onDecide({ decision: "cancel" })}
        />
      </ActionBar>
    </section>
  );
}

interface ReplyRowProps {
  run: AgentRunResponse;
  reply: BuyerReplyItem;
  checked: boolean;
  onToggle: () => void;
}

function ReplyRow({ run, reply, checked, onToggle }: ReplyRowProps) {
  const offer = run.allocations.find(
    (item) => item.buyer_id === reply.buyer_id,
  );
  const name = reply.buyer_name ?? offer?.buyer_name ?? "Pembeli";

  if (reply.action === "decline") {
    return (
      <li className="py-4 pl-8 text-slate-700">
        <p className="font-medium">{name}</p>
        <p className="text-sm">Menolak penawaran</p>
        <ReplyNote reply={reply} />
      </li>
    );
  }
  return (
    <li>
      <label className="flex cursor-pointer gap-3 py-4 hover:bg-slate-50">
        <input
          type="checkbox"
          checked={checked}
          onChange={onToggle}
          className="mt-0.5 size-5 shrink-0 accent-bawang-700"
        />
        <span className="min-w-0 grow">
          <span className="flex items-baseline justify-between gap-x-4">
            <span className="font-medium">{name}</span>
            <span className="shrink-0 font-semibold tabular-nums">
              {formatRupiah(reply.agreed_kg * reply.agreed_price_per_kg)}
            </span>
          </span>
          <span className="block text-sm text-slate-700">
            {reply.action === "accept" ? "Menerima" : "Menawar"}{" "}
            {formatKg(reply.agreed_kg)}, {formatRupiah(reply.agreed_price_per_kg)}{" "}
            per kg
          </span>
          {reply.action === "counter" && offer && (
            <span className="block text-sm text-amber-900">
              Penawaranmu {formatKg(offer.allocated_kg)},{" "}
              {formatRupiah(offer.offer_price_per_kg)} per kg
            </span>
          )}
          <ReplyNote reply={reply} />
        </span>
      </label>
    </li>
  );
}

function ReplyNote({ reply }: { reply: BuyerReplyItem }) {
  if (!reply.buyer_note) return null;
  return (
    <span className="mt-1 block text-sm break-words">
      Catatan: {reply.buyer_note}
    </span>
  );
}
