"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { SearchSelect } from "@/components/search-select";
import { AppBadge, NoAppBadge, Alert, Button, Card, Empty, Field, Input, PageHeader, cx } from "@/components/ui";
import { api, type StoreDetail, type StoreItem } from "@/lib/api";
import { formatRupiah, parseRupiah } from "@/lib/format";
import { useAsync } from "@/lib/use-async";
import { useAuth } from "@/lib/auth";

export default function StoreDetailPage() {
  const id = Number(useParams<{ id: string }>().id);
  const { data: store, error, reload } = useAsync(() => api.store(id), [id]);
  const [message, setMessage] = useState<string | null>(null);
  const canManage = useAuth().can("manage");

  async function run(fn: () => Promise<unknown>) {
    setMessage(null);
    try {
      await fn();
      await reload();
    } catch (e) {
      setMessage((e as Error).message);
    }
  }

  if (error) return <Alert tone="error">{error.message}</Alert>;
  if (!store) return <p className="text-sm text-slate-500">Memuat…</p>;

  return (
    <>
      <PageHeader
        title={<>{store.name}{store.applicationName ? <AppBadge name={store.applicationName} className="text-xs" /> : <NoAppBadge className="text-xs" />}</>}
        subtitle={store.isActive ? "Katalog barang toko" : "Toko nonaktif — tidak bisa dipilih untuk transaksi baru"}
        actions={
          <>
            <Link href="/stores" className="rounded-md px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-100">← Daftar toko</Link>
            {canManage && (
              <Link href={`/stores?copyFrom=${store.id}`} className="rounded-md bg-white px-3 py-1.5 text-sm font-medium text-slate-700 ring-1 ring-slate-300 hover:bg-slate-50">
                Salin toko
              </Link>
            )}
            <Link href={`/transactions?storeId=${store.id}`} className="rounded-md bg-white px-3 py-1.5 text-sm font-medium text-slate-700 ring-1 ring-slate-300 hover:bg-slate-50">
              Transaksi toko ini
            </Link>
            {canManage && (
              <Button variant="secondary" onClick={() => run(() => api.updateStore(store.id, { isActive: !store.isActive }))}>
                {store.isActive ? "Nonaktifkan" : "Aktifkan"}
              </Button>
            )}
          </>
        }
      />
      {message && <div className="mb-4"><Alert tone="error">{message}</Alert></div>}
      <div className="space-y-4">
        {canManage && <StoreInfoCard store={store} onSave={(body) => run(() => api.updateStore(store.id, body))} />}
        <Card title={`Barang (${store.items.filter((i) => i.isActive).length} aktif)`}>
          {canManage && (
            <Alert tone="info">
              Perubahan nama/harga langsung berlaku untuk transaksi <strong>draft</strong> yang memakai barang ini. Transaksi final tidak berubah.
            </Alert>
          )}
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[520px] text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-left text-xs text-slate-500">
                  <th className="py-2 font-medium">Nama barang</th>
                  <th className="w-40 py-2 text-right font-medium">Harga satuan</th>
                  {canManage && <th className="w-48 py-2 text-right font-medium">Aksi</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {store.items.map((item) => (
                  canManage ? (
                    <ItemRow key={item.id} storeId={store.id} item={item} run={run} />
                  ) : (
                    <tr key={item.id} className={cx(!item.isActive && "text-slate-400")}>
                      <td className="py-2">{item.itemName}{!item.isActive && " (nonaktif)"}</td>
                      <td className="py-2 text-right tabular-nums">{formatRupiah(item.unitPrice)}</td>
                    </tr>
                  )
                ))}
              </tbody>
            </table>
            {store.items.length === 0 && <Empty>Belum ada barang.</Empty>}
          </div>
          {canManage && <AddItem storeId={store.id} run={run} />}
        </Card>
      </div>
    </>
  );
}

function StoreInfoCard({ store, onSave }: { store: StoreDetail; onSave: (body: { name?: string; applicationId?: number | null }) => Promise<void> }) {
  const [name, setName] = useState(store.name);
  const [applicationId, setApplicationId] = useState(store.applicationId ? String(store.applicationId) : "");
  const { data: apps } = useAsync(() => api.applications(), []);
  useEffect(() => {
    setName(store.name);
    setApplicationId(store.applicationId ? String(store.applicationId) : "");
  }, [store.name, store.applicationId]);
  const appId = applicationId ? Number(applicationId) : null;
  const dirty = name.trim() !== store.name || appId !== store.applicationId;
  return (
    <Card title="Info toko">
      <form
        className="grid gap-3 sm:grid-cols-[1fr_260px_auto] sm:items-end"
        onSubmit={(e) => {
          e.preventDefault();
          if (!name.trim() || !dirty) return;
          void onSave({ ...(name.trim() !== store.name ? { name: name.trim() } : {}), ...(appId !== store.applicationId ? { applicationId: appId } : {}) });
        }}
      >
        <Field label="Nama toko">
          <Input value={name} maxLength={150} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Aplikasi">
          <SearchSelect
            aria-label="Aplikasi"
            value={applicationId}
            onChange={setApplicationId}
            searchPlaceholder="Cari aplikasi…"
            options={[
              { value: "", label: "Tanpa aplikasi (beli langsung)" },
              ...(apps ?? []).filter((a) => a.isActive || a.id === store.applicationId).map((a) => ({ value: String(a.id), label: a.name })),
            ]}
          />
        </Field>
        <Button type="submit" variant="secondary" disabled={!name.trim() || !dirty}>Simpan</Button>
      </form>
      <p className="mt-2 text-xs text-slate-500">Nama dan aplikasi pada transaksi draft dari toko ini ikut berubah; transaksi final tidak.</p>
    </Card>
  );
}

function ItemRow({ storeId, item, run }: { storeId: number; item: StoreItem; run: (fn: () => Promise<unknown>) => Promise<void> }) {
  const [name, setName] = useState(item.itemName);
  const [price, setPrice] = useState(item.unitPrice.toLocaleString("id-ID"));
  useEffect(() => {
    setName(item.itemName);
    setPrice(item.unitPrice.toLocaleString("id-ID"));
  }, [item.itemName, item.unitPrice]);

  const commit = () => {
    const n = parseRupiah(price);
    const v = name.trim();
    if (!v || n === null) {
      setName(item.itemName);
      setPrice(item.unitPrice.toLocaleString("id-ID"));
      return;
    }
    setPrice(n.toLocaleString("id-ID"));
    if (v === item.itemName && n === item.unitPrice) return;
    void run(() => api.updateStoreItem(storeId, item.id, { itemName: v, unitPrice: n }));
  };

  return (
    <tr className={cx(!item.isActive && "text-slate-400")}>
      <td className="py-1 pr-2">
        <Input value={name} maxLength={150} onChange={(e) => setName(e.target.value)} onBlur={commit} className={cx(!item.isActive && "text-slate-400")} />
      </td>
      <td className="py-1">
        <Input inputMode="numeric" value={price} onChange={(e) => setPrice(e.target.value)} onBlur={commit} className="text-right tabular-nums" />
      </td>
      <td className="py-1 text-right">
        <div className="inline-flex gap-1">
          <Button variant="ghost" onClick={() => run(() => api.updateStoreItem(storeId, item.id, { isActive: !item.isActive }))}>
            {item.isActive ? "Nonaktifkan" : "Aktifkan"}
          </Button>
          <Button
            variant="ghost"
            className="text-red-600 hover:bg-red-50"
            onClick={() => {
              if (confirm(`Hapus "${item.itemName}" dari katalog? Transaksi yang sudah memakai barang ini tidak terpengaruh.`)) {
                void run(() => api.deleteStoreItem(storeId, item.id));
              }
            }}
          >
            Hapus
          </Button>
        </div>
      </td>
    </tr>
  );
}

function AddItem({ storeId, run }: { storeId: number; run: (fn: () => Promise<unknown>) => Promise<void> }) {
  const [name, setName] = useState("");
  const [price, setPrice] = useState("");
  const ref = useRef<HTMLInputElement>(null);
  const unitPrice = parseRupiah(price);
  return (
    <form
      className="mt-3 flex flex-wrap gap-2 border-t border-slate-100 pt-3"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!name.trim() || unitPrice === null) return;
        await run(() => api.addStoreItem(storeId, { itemName: name.trim(), unitPrice }));
        setName("");
        setPrice("");
        ref.current?.focus();
      }}
    >
      <Input ref={ref} placeholder="Nama barang baru" value={name} maxLength={150} onChange={(e) => setName(e.target.value)} className="w-64" />
      <Input placeholder="Harga" inputMode="numeric" value={price} onChange={(e) => setPrice(e.target.value)} className="w-36 text-right tabular-nums" />
      <Button type="submit" disabled={!name.trim() || unitPrice === null}>+ Tambah barang</Button>
      {unitPrice !== null && <span className="self-center text-xs text-slate-500">{formatRupiah(unitPrice)}</span>}
    </form>
  );
}
