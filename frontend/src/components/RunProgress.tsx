// Posisi run di antara empat tahap. Dua di antaranya adalah persetujuan pengurus.
import type { RunStatus } from "../types/contract";

const STAGES = ["Perkiraan", "Penawaran", "Balasan", "Pesanan"];

const STAGE_INDEX: Partial<Record<RunStatus, number>> = {
  running: 0,
  rejected_uncertainty: 0,
  waiting_gate_1: 1,
  waiting_buyer: 2,
  waiting_gate_2: 3,
  completed: 4,
};

export function RunProgress({ status }: { status: RunStatus }) {
  const current = STAGE_INDEX[status];
  if (current === undefined) return null;
  const blocked = status === "rejected_uncertainty";

  return (
    <ol aria-label="Tahap" className="grid grid-cols-4 gap-1.5 text-sm max-[22rem]:text-xs">
      {STAGES.map((stage, index) => {
        const done = index < current;
        const active = index === current;
        const bar = blocked && active
          ? "bg-red-600"
          : done || active
            ? "bg-bawang-700"
            : "bg-slate-300";
        return (
          <li key={stage} aria-current={active ? "step" : undefined}>
            <span aria-hidden="true" className={`block h-1.5 rounded-full ${bar}`} />
            <span
              className={`mt-1.5 block ${active ? "font-semibold" : "text-slate-700"}`}
            >
              {stage}
              <span className="sr-only">
                {done
                  ? ", selesai"
                  : active
                    ? blocked
                      ? ", ditahan"
                      : ", sedang berjalan"
                    : ", belum mulai"}
              </span>
            </span>
          </li>
        );
      })}
    </ol>
  );
}
