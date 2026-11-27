"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { toBlob } from "html-to-image";
import { useRef, useState } from "react";
import { PaymentInfoCard } from "@/components/payment-info";
import { Issues, Reconciliation, ResultTable, Summary } from "@/components/results";
import { AppBadge, Alert, Button, Card, PageHeader, StatusBadge } from "@/components/ui";
import { api } from "@/lib/api";
import { formatDate, formatDateTime, formatRupiah } from "@/lib/format";
import { useAsync } from "@/lib/use-async";
import { useAuth } from "@/lib/auth";
import { withLightTheme } from "@/lib/theme";

export default function ResultPage() {
  const id = Number(useParams<{ id: string }>().id);
  const { data, error, setData } = useAsync(() => Promise.all([api.transaction(id), api.results(id)]), [id]);
  const { data: telegram } = useAsync(() => api.telegramStatus(), []);
  const [hideZero, setHideZero] = useState(false);
  const [message, setMessage] = useState<{ tone: "error" | "success"; text: string } | null>(null);
  const [sending, setSending] = useState(false);
  const summaryRef = useRef<HTMLDivElement>(null);
  const { can } = useAuth();

  /** Renders the "Ringkasan pembayaran per peserta" section to PNG and sends it with the payment caption. */
  async function sendToTelegram() {
    if (!summaryRef.current) return;
    setMessage(null);
    try {
      const { caption } = await api.telegramCaption(id);
      if (!confirm(`Kirim ringkasan ke Telegram dengan caption berikut?\n\n${caption}`)) return;
      setSending(true);
      // shared images always use the light palette, whatever theme the sender is viewing
      const node = summaryRef.current;
      const blob = await withLightTheme(() => toBlob(node, { pixelRatio: 2, backgroundColor: "#fcfdfe", cacheBust: true }));
      if (!blob) throw new Error("Gagal membuat gambar ringkasan");
      await api.sendTelegram(id, blob);
      setMessage({ tone: "success", text: "Ringkasan pembayaran terkirim ke Telegram." });
    } catch (e) {
      setMessage({ tone: "error", text: (e as Error).message });
    } finally {
      setSending(false);
    }
  }

  if (error) return <Alert tone="error">{error.message}</Alert>;
  if (!data) return <p className="text-sm text-slate-500">Memuat…</p>;
  const [detail, result] = data;
  const canWrite = can("write") && !detail.deletedAt;
  const payers = result.participants.filter((p) => p.subtotal !== 0 || p.finalAmount !== 0);
  // items ordered by each participant (result participantId = transaction participant id)
  const itemsOf = (tpId: number) =>
    detail.items
      .map((item) => ({ name: item.itemName, unitPrice: item.unitPrice, qty: item.quantities[tpId] ?? 0 }))
      .filter((i) => i.qty > 0);

  return (
    <>
      <PageHeader
        title={<span className="flex items-center gap-2">Hasil: {detail.name} <AppBadge name={detail.application?.name} className="ml-0 text-xs" /> <StatusBadge status={detail.status} /></span>}
        subtitle={
          <>
            {detail.transactionCode} · {formatDate(detail.transactionDate)}
            {detail.merchant && detail.merchant !== detail.name ? ` · ${detail.merchant}` : ""}
            {result.source === "snapshot" && detail.finalizedAt ? ` · difinalisasi ${formatDateTime(detail.finalizedAt)}` : ""}
          </>
        }
        actions={
          <>
            <Link href={`/transactions/${id}`} className="rounded-md px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-100">← Kembali</Link>
            <a href={api.exportUrl(id)} className="rounded-md bg-white px-3 py-1.5 text-sm font-medium text-slate-700 ring-1 ring-slate-300 hover:bg-slate-50">Ekspor XLSX</a>
            {canWrite && (
            <Button
              variant="secondary"
              onClick={sendToTelegram}
              disabled={sending || !telegram?.configured}
              title={telegram && !telegram.configured ? "Isi TELEGRAM_BOT_TOKEN dan TELEGRAM_CHAT_ID di apps/api/.env" : undefined}
            >
              {sending ? "Mengirim…" : "Kirim ke Telegram"}
            </Button>
            )}
            <Button onClick={() => window.print()}>Cetak / PDF</Button>
          </>
        }
      />
      {result.source === "live" && (
        <div className="mb-4">
          <Alert tone="warning">Transaksi masih draft — angka di bawah adalah preview dan dapat berubah sampai transaksi difinalisasi.</Alert>
        </div>
      )}
      {message && (
        <div className="no-print mb-4">
          <Alert tone={message.tone}>{message.text}</Alert>
        </div>
      )}
      {canWrite && telegram && !telegram.configured && (
        <div className="no-print mb-4">
          <Alert tone="info">
            Tombol <strong>Kirim ke Telegram</strong> aktif setelah <code>TELEGRAM_BOT_TOKEN</code> dan <code>TELEGRAM_CHAT_ID</code> diisi di <code>apps/api/.env</code> lalu API di-restart.
          </Alert>
        </div>
      )}
      <div className="space-y-4">
        <div className="no-print">
          <PaymentInfoCard
            readOnly={!canWrite}
            transactionId={id}
            value={detail}
            onSaved={(info) => setData([{ ...detail, ...info }, result])}
            onError={(text) => setMessage({ tone: "error", text })}
          />
        </div>
        {(detail.paymentTo || detail.paymentAccount) && (
          <div className="hidden rounded-md border border-slate-300 px-3 py-2 text-sm print:block">
            <strong>Pembayaran ke:</strong> {[detail.paymentTo, detail.paymentAccount].filter(Boolean).join(" — ")}
          </div>
        )}
        <div ref={summaryRef}>
        <Card title="Ringkasan pembayaran per peserta">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 print:grid-cols-2">
            {payers.map((p) => (
              <div key={p.participantId} className="break-inside-avoid rounded-md border border-slate-200">
                <div className="flex items-center justify-between border-b border-slate-100 px-3 py-2">
                  <span className="font-medium">{p.name}</span>
                  <span className="text-lg font-semibold tabular-nums text-brand-700">{formatRupiah(p.finalAmount)}</span>
                </div>
                <ul className="space-y-0.5 px-3 py-2 text-sm">
                  {itemsOf(p.participantId).map((i) => (
                    <li key={i.name} className="flex justify-between gap-3">
                      <span className="text-slate-700">
                        <span className="tabular-nums text-slate-500">{i.qty}×</span> {i.name}
                        <span className="ml-1 text-xs text-slate-400">@{formatRupiah(i.unitPrice)}</span>
                      </span>
                      <span className="shrink-0 tabular-nums">{formatRupiah(i.qty * i.unitPrice)}</span>
                    </li>
                  ))}
                </ul>
                <dl className="space-y-0.5 border-t border-slate-100 px-3 py-2 text-xs text-slate-600">
                  <div className="flex justify-between"><dt>Subtotal</dt><dd className="tabular-nums">{formatRupiah(p.subtotal)}</dd></div>
                  <div className="flex justify-between">
                    <dt>Promo - Parkir ({p.roundedPercentage}%)</dt>
                    <dd className="tabular-nums">{formatRupiah(-p.promoAllocation)}</dd>
                  </div>
                  <div className="flex justify-between font-semibold text-slate-800"><dt>Bayar</dt><dd className="tabular-nums">{formatRupiah(p.finalAmount)}</dd></div>
                </dl>
              </div>
            ))}
            {payers.length === 0 && <p className="text-sm text-slate-500">Belum ada tagihan.</p>}
          </div>
        </Card>
        </div>
        <div className="grid gap-4 lg:grid-cols-[1fr_340px]">
          <Card
            title="Rincian per peserta"
            actions={
              <label className="no-print flex items-center gap-1.5 text-xs text-slate-600">
                <input type="checkbox" checked={hideZero} onChange={(e) => setHideZero(e.target.checked)} /> Sembunyikan subtotal Rp0
              </label>
            }
          >
            <ResultTable result={result} hideZero={hideZero} />
          </Card>
          <div className="space-y-4">
            <Card title="Perhitungan">
              <Summary result={result} />
              <p className="mt-2 text-xs text-slate-400">Versi kalkulasi: {result.calculationVersion}</p>
            </Card>
            <Reconciliation result={result} />
            <Issues result={result} />
          </div>
        </div>
      </div>
    </>
  );
}
