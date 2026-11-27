"use client";

import Link from "next/link";
import { AppBadge, Alert, Card, Empty, PageHeader, StatusBadge } from "@/components/ui";
import { api } from "@/lib/api";
import { formatDate, formatRupiah } from "@/lib/format";
import { useAsync } from "@/lib/use-async";
import { useAuth } from "@/lib/auth";

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
      <p className="text-xs font-medium text-slate-500">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums text-slate-900">{value}</p>
      {hint && <p className="mt-0.5 text-xs text-slate-500">{hint}</p>}
    </div>
  );
}

export default function DashboardPage() {
  const { data, error } = useAsync(() => api.dashboard(), []);
  const { can } = useAuth();
  return (
    <>
      <PageHeader
        title="Dashboard"
        subtitle="Ringkasan belanja bersama"
        actions={
          can("write") && (
            <Link href="/transactions/new" className="rounded-md bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700">
              + Transaksi baru
            </Link>
          )
        }
      />
      {error && <Alert tone="error">{error.message}</Alert>}
      {data && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat label="Jumlah transaksi" value={String(data.transactionCount)} hint={`${data.finalizedCount} final · ${data.draftCount} draft`} />
            <Stat label="Total belanja (final)" value={formatRupiah(data.totalItemAmount)} hint="Subtotal kotor sebelum promo" />
            <Stat label="Total Promo - Parkir" value={formatRupiah(data.totalPromo)} hint="Hemat dari transaksi final" />
            <Stat label="Peserta aktif" value={String(data.activeParticipantCount)} />
          </div>
          <Card title="Transaksi terakhir" actions={<Link href="/transactions" className="text-sm text-brand-600 hover:underline">Lihat semua</Link>}>
            {data.recent.length === 0 ? (
              <Empty>Belum ada transaksi.</Empty>
            ) : (
              <ul className="divide-y divide-slate-100">
                {data.recent.map((t) => (
                  <li key={t.id}>
                    <Link href={`/transactions/${t.id}`} className="flex items-center justify-between gap-3 py-2.5 hover:bg-slate-50">
                      <div>
                        <p className="font-medium text-slate-800">{t.name}<AppBadge name={t.applicationName} /></p>
                        <p className="text-xs text-slate-500">
                          {t.transactionCode} · {formatDate(t.transactionDate)}
                          {t.merchant && t.merchant !== t.name ? ` · ${t.merchant}` : ""}
                        </p>
                      </div>
                      <div className="flex items-center gap-3">
                        {t.totalFinalAmount !== null && <span className="tabular-nums text-sm">{formatRupiah(t.totalFinalAmount)}</span>}
                        <StatusBadge status={t.status} />
                      </div>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      )}
    </>
  );
}
