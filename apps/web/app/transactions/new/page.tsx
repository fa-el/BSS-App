"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ParticipantPicker } from "@/components/participant-picker";
import { SearchSelect } from "@/components/search-select";
import { StoreItemPicker } from "@/components/store-item-picker";
import { Alert, Button, Card, Field, Input, PageHeader } from "@/components/ui";
import { api } from "@/lib/api";
import { storeLabel, today } from "@/lib/format";
import { useAsync } from "@/lib/use-async";

export default function NewTransactionPage() {
  const router = useRouter();
  const { data: people } = useAsync(() => api.participants({ active: true }), []);
  const { data: stores } = useAsync(() => api.stores({ active: true }), []);
  const [storeId, setStoreId] = useState<number | null>(null);
  const { data: catalog } = useAsync(() => (storeId ? api.store(storeId).then((s) => s.items.filter((i) => i.isActive)) : Promise.resolve([])), [storeId]);
  const [selectedItems, setSelectedItems] = useState<number[]>([]);
  const [form, setForm] = useState({ transactionDate: today(), notes: "" });
  const [selected, setSelected] = useState<number[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // all catalog items are selected by default, like the full item list on the Marlan sheet
  useEffect(() => setSelectedItems(catalog?.map((i) => i.id) ?? []), [catalog]);

  const store = stores?.find((s) => s.id === storeId);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!storeId) return;
    setSaving(true);
    setError(null);
    try {
      const trx = await api.createTransaction({ storeId, ...form, participantIds: selected, storeItemIds: selectedItems });
      router.push(`/transactions/${trx.id}`);
    } catch (err) {
      setError((err as Error).message);
      setSaving(false);
    }
  }

  return (
    <>
      <PageHeader title="Transaksi baru" subtitle="Pilih toko, barang dari katalog toko, dan peserta yang ikut" />
      <form onSubmit={submit} className="space-y-4">
        {error && <Alert tone="error">{error}</Alert>}
        <Card title="Toko & tanggal">
          {stores && stores.length === 0 ? (
            <Alert tone="warning" title="Belum ada toko aktif">
              <Link href="/stores" className="underline">Tambahkan toko</Link> beserta daftar barang dan harganya terlebih dahulu.
            </Alert>
          ) : (
            <div className="grid gap-3 sm:grid-cols-3">
              <Field label="Toko *" hint={<Link href="/stores" className="text-brand-600 hover:underline">Kelola toko & barang</Link>}>
                <SearchSelect
                  aria-label="Toko"
                  value={storeId ? String(storeId) : ""}
                  onChange={(v) => setStoreId(v ? Number(v) : null)}
                  placeholder="— pilih toko —"
                  searchPlaceholder="Cari nama toko atau aplikasi…"
                  options={(stores ?? []).map((s) => ({
                    value: String(s.id),
                    label: storeLabel(s.name, s.applicationName),
                    hint: s.applicationName ? `${s.itemCount} barang` : `${s.itemCount} barang · belum setting aplikasi`,
                  }))}
                />
              </Field>
              <Field label="Tanggal *">
                <Input required type="date" value={form.transactionDate} onChange={(e) => setForm({ ...form, transactionDate: e.target.value })} />
              </Field>
              <Field label="Catatan">
                <Input value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
              </Field>
            </div>
          )}
          {store && (
            <p className="mt-3 text-sm text-slate-600">
              Nama transaksi: <strong>{store.name}</strong>
              {store.applicationName && <> · aplikasi <strong>{store.applicationName}</strong></>}
            </p>
          )}
        </Card>

        {storeId && (
          <Card title={`Barang dari toko (${selectedItems.length} dipilih)`}>
            {catalog ? (
              catalog.length ? (
                <StoreItemPicker items={catalog} selected={selectedItems} onChange={setSelectedItems} />
              ) : (
                <Alert tone="warning">
                  Toko ini belum punya barang aktif. <Link href={`/stores/${storeId}`} className="underline">Tambahkan barang</Link>.
                </Alert>
              )
            ) : (
              <p className="text-sm text-slate-500">Memuat…</p>
            )}
            <p className="mt-3 text-xs text-slate-500">Kuantitas per peserta diisi pada tabel setelah transaksi dibuat. Barang lain dari toko yang sama bisa ditambahkan nanti.</p>
          </Card>
        )}

        <Card title={`Peserta (${selected.length} dipilih)`} actions={<Link href="/participants" className="text-sm text-brand-600 hover:underline">Kelola peserta</Link>}>
          {people ? <ParticipantPicker participants={people} selected={selected} onChange={setSelected} /> : <p className="text-sm text-slate-500">Memuat…</p>}
          <p className="mt-3 text-xs text-slate-500">Peserta yang tidak memesan tetap boleh disertakan; tagihannya akan Rp0.</p>
        </Card>
        <div className="flex justify-end gap-2">
          <Link href="/transactions" className="rounded-md px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-100">Batal</Link>
          <Button type="submit" disabled={saving || !storeId}>{saving ? "Menyimpan…" : "Buat transaksi"}</Button>
        </div>
      </form>
    </>
  );
}
