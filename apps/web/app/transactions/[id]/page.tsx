"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Matrix } from "@/components/matrix";
import { ParticipantPicker } from "@/components/participant-picker";
import { PaymentInfoCard } from "@/components/payment-info";
import { Issues, Reconciliation, ResultTable, Summary } from "@/components/results";
import { AppBadge, Alert, Button, Card, Field, Input, PageHeader, StatusBadge } from "@/components/ui";
import { api, ApiRequestError, type Result, type TransactionDetail } from "@/lib/api";
import { formatDate, formatDateTime, formatRupiah, parseRupiah } from "@/lib/format";
import { useAsync } from "@/lib/use-async";
import { useAuth } from "@/lib/auth";

export default function TransactionDetailPage() {
  const id = Number(useParams<{ id: string }>().id);
  const router = useRouter();
  const { data: detail, error, reload: reloadDetail, setData: setDetail } = useAsync(() => api.transaction(id), [id]);
  const { data: result, reload: reloadResult, setData: setResult } = useAsync(() => api.results(id), [id]);
  const [message, setMessage] = useState<{ tone: "error" | "success"; text: string } | null>(null);
  const { can } = useAuth();

  const reloadAll = async () => {
    await Promise.all([reloadDetail(), reloadResult()]);
  };
  const showError = (text: string) => setMessage({ tone: "error", text });

  if (error) return <Alert tone="error" title="Gagal memuat transaksi">{error.message}</Alert>;
  if (!detail) return <p className="text-sm text-slate-500">Memuat…</p>;
  const locked = detail.status === "FINALIZED";
  const deleted = !!detail.deletedAt;
  const canWrite = can("write") && !deleted;
  // inputs are disabled when finalized, deleted, or the role may not edit transactions
  const readOnly = locked || !canWrite;
  const showFinalize = !deleted && (detail.status === "DRAFT" ? can("write") : can("manage"));

  return (
    <>
      <PageHeader
        title={
          <span className="flex items-center gap-2">
            {detail.name}
            <AppBadge name={detail.application?.name} className="ml-0 text-xs" />
            <StatusBadge status={detail.status} />
          </span>
        }
        subtitle={
          <>
            {detail.transactionCode} · {formatDate(detail.transactionDate)} · diinput oleh{" "}
            <strong className="font-medium text-slate-700">{detail.createdByName ?? "—"}</strong> ({formatDateTime(detail.createdAt)})
          </>
        }
        actions={
          <>
            <Link href={`/transactions/${id}/result`} className="rounded-md bg-white px-3 py-1.5 text-sm font-medium text-slate-700 ring-1 ring-slate-300 hover:bg-slate-50">
              Hasil & cetak
            </Link>
            <a href={api.exportUrl(id)} className="rounded-md bg-white px-3 py-1.5 text-sm font-medium text-slate-700 ring-1 ring-slate-300 hover:bg-slate-50">
              Ekspor XLSX
            </a>
            {!locked && canWrite && (
              <Button
                variant="ghost"
                className="text-red-600 hover:bg-red-50"
                onClick={async () => {
                  if (!confirm("Hapus transaksi draft ini?")) return;
                  try {
                    await api.deleteTransaction(id);
                    router.push("/transactions");
                  } catch (e) {
                    showError((e as Error).message);
                  }
                }}
              >
                Hapus
              </Button>
            )}
          </>
        }
      />

      {message && (
        <div className="mb-4">
          <Alert tone={message.tone}>
            <div className="flex justify-between gap-3">
              <span>{message.text}</span>
              <button className="text-xs opacity-70 hover:opacity-100" onClick={() => setMessage(null)}>tutup</button>
            </div>
          </Alert>
        </div>
      )}
      {deleted && (
        <div className="mb-4">
          <Alert tone="error" title="Transaksi ini sudah dihapus">
            Dihapus oleh <strong>{detail.deletedByName ?? "—"}</strong> pada {formatDateTime(detail.deletedAt!)}. Data ditampilkan hanya untuk dibaca.
          </Alert>
        </div>
      )}
      {locked && !deleted && (
        <div className="mb-4">
          <Alert tone="info" title="Transaksi sudah final">
            Data terkunci dan hasil disimpan sebagai snapshot{detail.finalizedAt ? ` (${formatDateTime(detail.finalizedAt)})` : ""}. Buka kembali transaksi untuk mengubah data.
          </Alert>
        </div>
      )}

      <div className="space-y-4">
        <HeaderCard detail={detail} locked={readOnly} onSaved={reloadDetail} onError={showError} />
        <ParticipantsCard detail={detail} locked={readOnly} onChanged={reloadAll} onError={showError} />
        <Card title="Item belanja × peserta">
          <Matrix
            detail={detail}
            locked={readOnly}
            onSaved={(r) => setResult(r)}
            onStructureChange={reloadAll}
            onError={showError}
          />
        </Card>
        <div className="grid gap-4 lg:grid-cols-[360px_1fr]">
          <PricingCard
            detail={detail}
            result={result}
            locked={readOnly}
            onSaved={(r, pricing) => {
              setResult(r);
              setDetail({ ...detail, ...pricing });
            }}
            onError={showError}
          />
          <Card title={`Kalkulasi ${result?.source === "snapshot" ? "(snapshot final)" : "(dihitung di server)"}`}>
            {result ? (
              <div className="space-y-4">
                <Issues result={result} />
                <ResultTable result={result} />
              </div>
            ) : (
              <p className="text-sm text-slate-500">Memuat…</p>
            )}
          </Card>
        </div>
        <div className="grid items-start gap-4 lg:grid-cols-2">
          {result && showFinalize && (
            <FinalizeCard
              detail={detail}
              result={result}
              onDone={async (text) => {
                setMessage({ tone: "success", text });
                await reloadAll();
              }}
              onError={showError}
            />
          )}
          <PaymentInfoCard
            layout="stack"
            readOnly={!canWrite}
            transactionId={detail.id}
            value={detail}
            onSaved={(info) => setDetail({ ...detail, ...info })}
            onError={showError}
          />
        </div>
        {detail.events.length > 0 && (
          <Card title="Riwayat status">
            <ul className="space-y-1.5 text-sm">
              {detail.events.map((e) => (
                <li key={e.id} className="flex gap-3">
                  <span className="w-40 shrink-0 text-slate-500">{formatDateTime(e.createdAt)}</span>
                  <span className="font-medium">{e.action === "FINALIZE" ? "Finalisasi" : e.action === "REOPEN" ? "Dibuka kembali" : e.action}</span>
                  <span className="text-slate-500">oleh {e.byName ?? "—"}</span>
                  {e.note && <span className="text-slate-600">— {e.note}</span>}
                </li>
              ))}
            </ul>
          </Card>
        )}
      </div>
    </>
  );
}

function HeaderCard({ detail, locked, onSaved, onError }: { detail: TransactionDetail; locked: boolean; onSaved: () => Promise<void>; onError: (m: string) => void }) {
  const initial = () => ({ transactionDate: detail.transactionDate, notes: detail.notes ?? "" });
  const [form, setForm] = useState(initial);
  const [editing, setEditing] = useState(false);
  useEffect(() => setForm(initial()), [detail]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!editing) {
    return (
      <Card title="Header transaksi" actions={!locked && <Button variant="secondary" onClick={() => setEditing(true)}>Ubah</Button>}>
        <dl className="grid gap-3 text-sm sm:grid-cols-4">
          <div>
            <dt className="text-xs text-slate-500">Toko (nama transaksi)</dt>
            <dd>
              {detail.store ? (
                <Link href={`/stores/${detail.store.id}`} className="text-brand-700 hover:underline">{detail.store.name}</Link>
              ) : (
                <>{detail.name}{detail.merchant && detail.merchant !== detail.name ? ` · ${detail.merchant}` : ""}</>
              )}
            </dd>
          </div>
          <div><dt className="text-xs text-slate-500">Aplikasi</dt><dd>{detail.application?.name ?? "Tanpa aplikasi"}</dd></div>
          <div><dt className="text-xs text-slate-500">Tanggal</dt><dd>{formatDate(detail.transactionDate)}</dd></div>
          <div><dt className="text-xs text-slate-500">Catatan</dt><dd className="whitespace-pre-wrap">{detail.notes ?? "—"}</dd></div>
        </dl>
      </Card>
    );
  }
  return (
    <Card title="Ubah header transaksi">
      <form
        className="grid gap-3 sm:grid-cols-2"
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            await api.updateTransaction(detail.id, { transactionDate: form.transactionDate, notes: form.notes || null });
            setEditing(false);
            await onSaved();
          } catch (err) {
            onError((err as Error).message);
          }
        }}
      >
        <p className="text-sm text-slate-600 sm:col-span-2">Nama transaksi mengikuti nama toko{detail.store ? ` (${detail.store.name})` : ""}.</p>
        <Field label="Tanggal *"><Input required type="date" value={form.transactionDate} onChange={(e) => setForm({ ...form, transactionDate: e.target.value })} /></Field>
        <Field label="Catatan"><Input value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></Field>
        <div className="flex gap-2 sm:col-span-2">
          <Button type="submit">Simpan</Button>
          <Button type="button" variant="ghost" onClick={() => setEditing(false)}>Batal</Button>
        </div>
      </form>
    </Card>
  );
}

function ParticipantsCard({ detail, locked, onChanged, onError }: { detail: TransactionDetail; locked: boolean; onChanged: () => Promise<void>; onError: (m: string) => void }) {
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<number[]>([]);
  const { data: people } = useAsync(() => (open ? api.participants({ active: true }) : Promise.resolve([])), [open]);
  if (locked) return null;
  return (
    <Card
      title={`Peserta transaksi (${detail.participants.length})`}
      actions={<Button variant="secondary" onClick={() => setOpen(!open)}>{open ? "Tutup" : "+ Tambah peserta"}</Button>}
    >
      {!open && (
        <p className="text-sm text-slate-600">
          {detail.participants.length ? detail.participants.map((p) => p.name).join(", ") : "Belum ada peserta. Tambahkan peserta sebelum mengisi kuantitas."}
          <span className="block text-xs text-slate-400">Arahkan kursor ke nama kolom pada tabel untuk melepas peserta yang belum memesan.</span>
        </p>
      )}
      {open && people && (
        <div className="space-y-3">
          <ParticipantPicker participants={people} selected={selected} onChange={setSelected} disabledIds={detail.participants.map((p) => p.participantId)} />
          <Button
            disabled={!selected.length}
            onClick={async () => {
              try {
                await api.addParticipants(detail.id, selected);
                setSelected([]);
                setOpen(false);
                await onChanged();
              } catch (e) {
                onError((e as Error).message);
              }
            }}
          >
            Tambahkan {selected.length || ""} peserta
          </Button>
        </div>
      )}
    </Card>
  );
}

function PricingCard({
  detail,
  result,
  locked,
  onSaved,
  onError,
}: {
  detail: TransactionDetail;
  result?: Result;
  locked: boolean;
  onSaved: (r: Result, pricing: { finalPrice: number; parkingAmount: number }) => void;
  onError: (m: string) => void;
}) {
  const fmt = (n: number) => (n ? n.toLocaleString("id-ID") : "");
  const [finalPrice, setFinalPrice] = useState(fmt(detail.finalPrice));
  const [parking, setParking] = useState(fmt(detail.parkingAmount));
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setFinalPrice(fmt(detail.finalPrice));
    setParking(fmt(detail.parkingAmount));
  }, [detail.finalPrice, detail.parkingAmount]);

  const fp = parseRupiah(finalPrice) ?? 0;
  const pk = parseRupiah(parking) ?? 0;
  const dirty = fp !== detail.finalPrice || pk !== detail.parkingAmount;

  return (
    <Card title="Harga final & parkir">
      <form
        className="space-y-3"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          try {
            const r = await api.savePricing(detail.id, { finalPrice: fp, parkingAmount: pk });
            onSaved(r, { finalPrice: fp, parkingAmount: pk });
          } catch (err) {
            onError((err as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        <Field label="Harga final" hint="Total makanan setelah promo, sebelum parkir (dari struk/aplikasi).">
          <Input inputMode="numeric" disabled={locked} value={finalPrice} onChange={(e) => setFinalPrice(e.target.value)} onBlur={() => setFinalPrice(fmt(fp))} placeholder="0" className="text-right tabular-nums" />
        </Field>
        <Field label="Parkir" hint="Dikurangkan saat membentuk Promo - Parkir; tidak ditambahkan lagi per peserta.">
          <Input inputMode="numeric" disabled={locked} value={parking} onChange={(e) => setParking(e.target.value)} onBlur={() => setParking(fmt(pk))} placeholder="0" className="text-right tabular-nums" />
        </Field>
        {!locked && (
          <Button type="submit" className="w-full" disabled={busy || !dirty}>
            {busy ? "Menghitung…" : dirty ? "Simpan & hitung ulang" : "Tersimpan"}
          </Button>
        )}
      </form>
      {result && (
        <div className="mt-4 space-y-3 border-t border-slate-100 pt-3">
          <Summary result={result} />
          <Reconciliation result={result} />
        </div>
      )}
    </Card>
  );
}

function FinalizeCard({ detail, result, onDone, onError }: { detail: TransactionDetail; result: Result; onDone: (m: string) => Promise<void>; onError: (m: string) => void }) {
  const [ack, setAck] = useState(false);
  const [note, setNote] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const blocking = result.issues.filter((i) => i.blocking && i.code !== "ZERO_TOTAL");

  if (detail.status === "FINALIZED") {
    return (
      <Card title="Buka kembali transaksi">
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!confirm("Buka kembali transaksi? Snapshot hasil akan dicatat di riwayat lalu dihapus dari transaksi.")) return;
            setBusy(true);
            try {
              await api.reopen(detail.id, reason);
              setReason("");
              await onDone("Transaksi dibuka kembali sebagai draft.");
            } catch (err) {
              onError((err as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          <div className="min-w-64 flex-1">
            <Field label="Alasan (wajib, tercatat di audit trail)">
              <Input required value={reason} onChange={(e) => setReason(e.target.value)} placeholder="mis. salah input kuantitas" />
            </Field>
          </div>
          <Button type="submit" variant="secondary" disabled={busy || !reason.trim()}>Buka kembali</Button>
        </form>
      </Card>
    );
  }

  const canFinalize = result.isValid && detail.participants.length > 0 && (blocking.length === 0 || ack);
  return (
    <Card title="Finalisasi">
      <div className="space-y-3">
        <p className="text-sm text-slate-600">
          Finalisasi menyimpan snapshot hasil dan mengunci transaksi. Total yang akan dikunci:{" "}
          <strong className="tabular-nums">{formatRupiah(result.totalFinalAmount)}</strong>.
        </p>
        {!result.isValid && <Alert tone="warning">Kalkulasi belum valid — isi item dan kuantitas terlebih dahulu.</Alert>}
        {blocking.length > 0 && (
          <label className="flex items-start gap-2 rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-900">
            <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} className="mt-0.5" />
            <span>
              Saya memahami masalah berikut dan tetap ingin memfinalisasi tanpa penyesuaian otomatis:
              <ul className="mt-1 list-disc pl-5">{blocking.map((i) => <li key={i.code}>{i.message}</li>)}</ul>
            </span>
          </label>
        )}
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-64 flex-1">
            <Field label="Catatan finalisasi (opsional)">
              <Input value={note} onChange={(e) => setNote(e.target.value)} />
            </Field>
          </div>
          <Button
            disabled={busy || !canFinalize}
            onClick={async () => {
              setBusy(true);
              try {
                await api.finalize(detail.id, { acknowledgeIssues: ack, note: note || undefined });
                await onDone("Transaksi berhasil difinalisasi.");
              } catch (err) {
                onError(err instanceof ApiRequestError ? err.message : String(err));
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy ? "Memproses…" : "Finalisasi transaksi"}
          </Button>
        </div>
      </div>
    </Card>
  );
}
