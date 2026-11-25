"use client";

import type { Result } from "@/lib/api";
import { formatPercent, formatRupiah } from "@/lib/format";
import { Alert, cx } from "./ui";

export function Summary({ result }: { result: Result }) {
  const rows: [string, number, string?][] = [
    ["Total harga barang (subtotal kotor)", result.totalItemAmount],
    ["Harga final", result.finalPrice],
    ["Parkir", result.parkingAmount],
    ["Promo - Parkir", result.promoParking, "= total harga barang − harga final − parkir"],
  ];
  return (
    <dl className="divide-y divide-slate-100 text-sm">
      {rows.map(([label, value, hint]) => (
        <div key={label} className="flex items-baseline justify-between gap-3 py-1.5">
          <dt className="text-slate-600">
            {label}
            {hint && <span className="block text-xs text-slate-400">{hint}</span>}
          </dt>
          <dd className={cx("tabular-nums font-medium", value < 0 && "text-red-600")}>{formatRupiah(value)}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Reconciliation({ result }: { result: Result }) {
  const ok = result.isReconciled;
  return (
    <div className={cx("rounded-md border p-3 text-sm", ok ? "border-emerald-200 bg-emerald-50" : "border-red-200 bg-red-50")}>
      <div className="flex items-center justify-between">
        <span className="font-semibold">Rekonsiliasi</span>
        <span className={cx("rounded-full px-2 py-0.5 text-xs font-semibold", ok ? "bg-emerald-600 text-white" : "bg-red-600 text-white")}>
          {ok ? "COCOK" : "TIDAK COCOK"}
        </span>
      </div>
      <dl className="mt-2 space-y-1">
        <div className="flex justify-between">
          <dt>Jumlah tagihan peserta</dt>
          <dd className="tabular-nums">{formatRupiah(result.totalFinalAmount)}</dd>
        </div>
        <div className="flex justify-between">
          <dt>Harga final + parkir</dt>
          <dd className="tabular-nums">{formatRupiah(result.expectedFinalAmount)}</dd>
        </div>
        <div className="flex justify-between font-semibold">
          <dt>Selisih</dt>
          <dd className="tabular-nums">{formatRupiah(result.reconciliationDifference)}</dd>
        </div>
      </dl>
    </div>
  );
}

export function Issues({ result }: { result: Result }) {
  if (!result.issues.length) return null;
  return (
    <div className="space-y-2">
      {result.issues.map((i) => (
        <Alert key={i.code} tone={i.blocking ? "error" : "warning"} title={i.blocking ? "Perlu perhatian" : "Catatan"}>
          {i.message}
        </Alert>
      ))}
    </div>
  );
}

export function ResultTable({ result, hideZero = false }: { result: Result; hideZero?: boolean }) {
  const rows = hideZero ? result.participants.filter((p) => p.subtotal !== 0) : result.participants;
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[640px] text-sm">
        <thead>
          <tr className="border-b border-slate-200 text-xs text-slate-500">
            <th className="py-2 text-left font-medium">Peserta</th>
            <th className="py-2 text-right font-medium">Subtotal</th>
            <th className="py-2 text-right font-medium">Persen</th>
            <th className="py-2 text-right font-medium">Bulat</th>
            <th className="py-2 text-right font-medium">Alokasi promo</th>
            <th className="py-2 text-right font-medium">Bayar</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.map((p) => (
            <tr key={p.participantId} className={cx(p.subtotal === 0 && "text-slate-400")}>
              <td className="py-1.5">{p.name}</td>
              <td className="py-1.5 text-right tabular-nums">{formatRupiah(p.subtotal)}</td>
              <td className="py-1.5 text-right tabular-nums">{formatPercent(p.percentage)}</td>
              <td className="py-1.5 text-right tabular-nums">{p.roundedPercentage}%</td>
              <td className="py-1.5 text-right tabular-nums">{formatRupiah(p.promoAllocation)}</td>
              <td className="py-1.5 text-right font-semibold tabular-nums">{formatRupiah(p.finalAmount)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="border-t-2 border-slate-300 font-semibold">
            <td className="py-2">TOTAL</td>
            <td className="py-2 text-right tabular-nums">{formatRupiah(result.totalItemAmount)}</td>
            <td className="py-2 text-right tabular-nums">{result.totalItemAmount ? formatPercent(100) : formatPercent(0)}</td>
            <td className={cx("py-2 text-right tabular-nums", result.totalItemAmount > 0 && result.totalRoundedPercentage !== 100 && "text-red-600")}>
              {result.totalRoundedPercentage}%
            </td>
            <td className="py-2 text-right tabular-nums">{formatRupiah(result.totalPromoAllocation)}</td>
            <td className="py-2 text-right tabular-nums">{formatRupiah(result.totalFinalAmount)}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}
