"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { SearchSelect } from "@/components/search-select";
import { AppBadge, Alert, Button, Card, Empty, Input, PageHeader, StatusBadge } from "@/components/ui";
import { api, type Status } from "@/lib/api";
import { formatDate, formatRupiah } from "@/lib/format";
import { useAsync } from "@/lib/use-async";
import { useAuth } from "@/lib/auth";

export default function TransactionsPage() {
  return (
    <Suspense>
      <TransactionList />
    </Suspense>
  );
}

function TransactionList() {
  const router = useRouter();
  const params = useSearchParams();
  const { can } = useAuth();
  const [storeId, setStoreId] = useState<number | undefined>(Number(params.get("storeId")) || undefined);
  const [applicationId, setApplicationId] = useState<number | undefined>(Number(params.get("applicationId")) || undefined);
  const { data: stores } = useAsync(() => api.stores(), []);
  const { data: apps } = useAsync(() => api.applications(), []);
  const [q, setQ] = useState("");
  const [status, setStatus] = useState<Status | "">("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [page, setPage] = useState(1);
  const { data, error } = useAsync(() => api.transactions({ q, status, storeId, applicationId, dateFrom, dateTo, page }),
    [q, status, storeId, applicationId, dateFrom, dateTo, page],
  );
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const resetPage = <T,>(fn: (v: T) => void) => (v: T) => {
    fn(v);
    setPage(1);
  };

  return (
    <>
      <PageHeader
        title="Transaksi"
        subtitle="Riwayat belanja bersama"
        actions={
          can("write") && (
            <Link href="/transactions/new" className="rounded-md bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700">
              + Transaksi baru
            </Link>
          )
        }
      />
      <Card>
        <div className="mb-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-[1fr_220px_160px_140px_150px_150px]">
          <Input placeholder="Cari toko atau kode…" value={q} onChange={(e) => resetPage(setQ)(e.target.value)} />
          <SearchSelect
            aria-label="Filter toko"
            value={storeId ? String(storeId) : ""}
            onChange={(v) => resetPage(setStoreId)(v ? Number(v) : undefined)}
            searchPlaceholder="Cari toko…"
            options={[{ value: "", label: "Semua toko" }, ...(stores ?? []).map((s) => ({ value: String(s.id), label: s.name, hint: s.applicationName ?? undefined }))]}
          />
          <SearchSelect
            aria-label="Filter aplikasi"
            value={applicationId ? String(applicationId) : ""}
            onChange={(v) => resetPage(setApplicationId)(v ? Number(v) : undefined)}
            searchPlaceholder="Cari aplikasi…"
            options={[{ value: "", label: "Semua aplikasi" }, ...(apps ?? []).map((a) => ({ value: String(a.id), label: a.name }))]}
          />
          <SearchSelect
            aria-label="Filter status"
            value={status}
            onChange={(v) => resetPage(setStatus)(v as Status | "")}
            options={[
              { value: "", label: "Semua status" },
              { value: "DRAFT", label: "Draft" },
              { value: "FINALIZED", label: "Final" },
              { value: "DELETED", label: "Dihapus" },
            ]}
          />
          <Input type="date" value={dateFrom} onChange={(e) => resetPage(setDateFrom)(e.target.value)} title="Dari tanggal" />
          <Input type="date" value={dateTo} onChange={(e) => resetPage(setDateTo)(e.target.value)} title="Sampai tanggal" />
        </div>
        {error && <Alert tone="error">{error.message}</Alert>}
        {data && data.data.length === 0 && <Empty>Tidak ada transaksi yang cocok.</Empty>}
        {data && data.data.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-left text-xs text-slate-500">
                  <th className="py-2 font-medium">Toko / transaksi</th>
                  <th className="py-2 font-medium">Tanggal</th>
                  <th className="py-2 text-right font-medium">Peserta</th>
                  <th className="py-2 text-right font-medium">Harga final + parkir</th>
                  <th className="py-2 text-right font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.data.map((t) => (
                  <tr
                    key={t.id}
                    onClick={(e) => {
                      // let the name link handle its own clicks (incl. ctrl/middle-click for a new tab)
                      if ((e.target as HTMLElement).closest("a")) return;
                      router.push(`/transactions/${t.id}`);
                    }}
                    className="cursor-pointer hover:bg-slate-50"
                  >
                    <td className="py-2.5">
                      <Link href={`/transactions/${t.id}`} className="font-medium text-brand-700 hover:underline">{t.name}</Link>
                      <AppBadge name={t.applicationName} />
                      <p className="text-xs text-slate-500">
                        {t.transactionCode}
                        {t.createdByName && <> · oleh {t.createdByName}</>}
                        {t.deletedAt && <span className="text-red-600"> · dihapus{t.deletedByName ? ` oleh ${t.deletedByName}` : ""}</span>}
                      </p>
                    </td>
                    <td className="py-2.5">{formatDate(t.transactionDate)}</td>
                    <td className="py-2.5 text-right tabular-nums">{t.participantCount}</td>
                    <td className="py-2.5 text-right tabular-nums">{formatRupiah(t.totalFinalAmount ?? t.finalPrice + t.parkingAmount)}</td>
                    <td className="py-2.5 text-right">
                      {t.deletedAt ? (
                        <span className="inline-flex rounded-full bg-red-100 px-2 py-0.5 text-xs font-medium text-red-800">Dihapus</span>
                      ) : (
                        <StatusBadge status={t.status} />
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {data && pages > 1 && (
          <div className="mt-4 flex items-center justify-end gap-2 text-sm">
            <Button variant="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>Sebelumnya</Button>
            <span className="text-slate-500">Hal. {page} / {pages}</span>
            <Button variant="secondary" disabled={page >= pages} onClick={() => setPage(page + 1)}>Berikutnya</Button>
          </div>
        )}
      </Card>
    </>
  );
}
