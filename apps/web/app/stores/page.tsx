"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";
import { SearchSelect } from "@/components/search-select";
import { AppBadge, NoAppBadge, Alert, Button, Card, Empty, Field, Input, PageHeader, cx } from "@/components/ui";
import { api } from "@/lib/api";
import { parseRupiah, storeLabel } from "@/lib/format";
import { useAsync } from "@/lib/use-async";
import { useAuth } from "@/lib/auth";

type Row = { itemName: string; price: string };
const emptyRow = (): Row => ({ itemName: "", price: "" });

export default function StoresPage() {
  return (
    <Suspense>
      <Stores />
    </Suspense>
  );
}

function Stores() {
  const router = useRouter();
  const canManage = useAuth().can("manage");
  const [q, setQ] = useState("");
  // "" = all, "none" = without app, otherwise application id
  const params = useSearchParams();
  const [appFilter, setAppFilter] = useState(params.get("applicationId") ?? "");
  const { data: apps } = useAsync(() => api.applications(), []);
  const { data, error } = useAsync(
    () => api.stores({ q, applicationId: appFilter === "" ? undefined : appFilter === "none" ? "none" : Number(appFilter) }),
    [q, appFilter],
  );
  const [name, setName] = useState("");
  const [applicationId, setApplicationId] = useState("");
  const [rows, setRows] = useState<Row[]>([emptyRow(), emptyRow(), emptyRow()]);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // full list (unfiltered) for the copy source picker and the duplicate check
  const { data: allStores } = useAsync(() => api.stores(), []);
  const [copyFrom, setCopyFrom] = useState("");
  const [copied, setCopied] = useState<{ label: string; count: number } | null>(null);
  const formRef = useRef<HTMLDivElement>(null);

  /** Prefills the form with a store's name and catalog; the target app is chosen by the user. */
  async function copyStore(id: string) {
    setCopyFrom(id);
    setFormError(null);
    if (!id) {
      setCopied(null);
      return;
    }
    try {
      const src = await api.store(Number(id));
      const items = src.items.filter((i) => i.isActive);
      setName(src.name);
      setApplicationId("");
      setRows([...items.map((i) => ({ itemName: i.itemName, price: i.unitPrice.toLocaleString("id-ID") })), emptyRow()]);
      setCopied({ label: storeLabel(src.name, src.applicationName), count: items.length });
    } catch (e) {
      setFormError((e as Error).message);
    }
  }

  // /stores?copyFrom=<id> (from the store detail page)
  const copyParam = params.get("copyFrom");
  useEffect(() => {
    if (copyParam) {
      void copyStore(copyParam);
      formRef.current?.scrollIntoView({ block: "start" });
    }
  }, [copyParam]); // eslint-disable-line react-hooks/exhaustive-deps

  const appId = applicationId ? Number(applicationId) : null;
  const duplicate = allStores?.find((s) => s.name.toLowerCase() === name.trim().toLowerCase() && s.applicationId === appId);

  const filled = rows.filter((r) => r.itemName.trim() || r.price.trim());
  const invalid = filled.some((r) => !r.itemName.trim() || parseRupiah(r.price) === null);
  const setRow = (i: number, patch: Partial<Row>) => {
    const next = rows.map((r, idx) => (idx === i ? { ...r, ...patch } : r));
    // keep one empty row at the bottom for fast entry
    if (i === rows.length - 1 && (patch.itemName || patch.price)) next.push(emptyRow());
    setRows(next);
  };

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setFormError(null);
    try {
      const store = await api.createStore({
        name: name.trim(),
        applicationId: applicationId ? Number(applicationId) : null,
        items: filled.map((r) => ({ itemName: r.itemName.trim(), unitPrice: parseRupiah(r.price)! })),
      });
      router.push(`/stores/${store.id}`);
    } catch (err) {
      setFormError((err as Error).message);
      setSaving(false);
    }
  }

  return (
    <>
      <PageHeader title="Toko" subtitle="Daftar toko beserta katalog barang dan harganya" />
      <div className={canManage ? "grid gap-4 lg:grid-cols-[1fr_420px]" : "grid gap-4"}>
        <Card
          title={`Daftar toko${data ? ` (${data.length})` : ""}`}
          actions={
            <div className="flex gap-2">
              <Input placeholder="Cari toko…" value={q} onChange={(e) => setQ(e.target.value)} className="w-44" />
              <SearchSelect
                aria-label="Filter aplikasi"
                value={appFilter}
                onChange={setAppFilter}
                searchPlaceholder="Cari aplikasi…"
                className="w-44"
                options={[
                  { value: "", label: "Semua aplikasi" },
                  { value: "none", label: "Belum setting aplikasi" },
                  ...(apps ?? []).map((a) => ({ value: String(a.id), label: a.name })),
                ]}
              />
            </div>
          }
        >
          {error && <Alert tone="error">{error.message}</Alert>}
          {data && data.length === 0 && <Empty>Belum ada toko. Tambahkan toko beserta daftar barangnya.</Empty>}
          {data && data.length > 0 && (
            <ul className="divide-y divide-slate-100">
              {data.map((s) => (
                <li key={s.id}>
                  <Link href={`/stores/${s.id}`} className="flex items-center justify-between gap-3 py-2.5 hover:bg-slate-50">
                    <span className={cx("font-medium", s.isActive ? "text-slate-800" : "text-slate-400")}>
                      {s.name}
                      {s.applicationName ? <AppBadge name={s.applicationName} /> : <NoAppBadge />}
                    </span>
                    <span className="flex items-center gap-2 text-xs text-slate-500">
                      {s.itemCount} barang
                      {!s.isActive && <span className="rounded-full bg-slate-100 px-2 py-0.5">Nonaktif</span>}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>

        {canManage && (
        <div ref={formRef} className="scroll-mt-20">
        <Card title="Tambah toko">
          <form onSubmit={submit} className="space-y-3">
            {formError && <Alert tone="error">{formError}</Alert>}
            <Field label="Salin dari toko (opsional)" hint="Nama dan daftar barang akan disalin; harga tetap bisa diubah sebelum disimpan.">
              <SearchSelect
                aria-label="Salin dari toko"
                value={copyFrom}
                onChange={(v) => void copyStore(v)}
                placeholder="— tidak menyalin —"
                searchPlaceholder="Cari toko atau aplikasi…"
                options={[
                  { value: "", label: "— tidak menyalin —" },
                  ...(allStores ?? []).map((s) => ({ value: String(s.id), label: storeLabel(s.name, s.applicationName), hint: `${s.itemCount} barang` })),
                ]}
              />
            </Field>
            {copied && (
              <Alert tone="info">
                Menyalin {copied.count} barang dari <strong>{copied.label}</strong>. Pilih aplikasi tujuan, atau ubah nama toko.
              </Alert>
            )}
            <Field label="Nama toko *" hint="Nama ini dipakai sebagai nama transaksi.">
              <Input required maxLength={150} value={name} onChange={(e) => setName(e.target.value)} placeholder="mis. Tinutuan Marlan" />
            </Field>
            <Field label="Aplikasi" hint={<>Kosongkan jika beli langsung. <Link href="/applications" className="text-brand-600 hover:underline">Kelola aplikasi</Link></>}>
              <SearchSelect
                aria-label="Aplikasi"
                value={applicationId}
                onChange={setApplicationId}
                searchPlaceholder="Cari aplikasi…"
                options={[{ value: "", label: "Tanpa aplikasi (beli langsung)" }, ...(apps ?? []).filter((a) => a.isActive).map((a) => ({ value: String(a.id), label: a.name }))]}
              />
            </Field>
            <div>
              <p className="mb-1 text-xs font-medium text-slate-600">Daftar barang & harga</p>
              <div className="space-y-1.5">
                {rows.map((r, i) => (
                  <div key={i} className="flex gap-1.5">
                    <Input placeholder="Nama barang" value={r.itemName} maxLength={150} onChange={(e) => setRow(i, { itemName: e.target.value })} />
                    <Input
                      placeholder="Harga"
                      inputMode="numeric"
                      value={r.price}
                      onChange={(e) => setRow(i, { price: e.target.value })}
                      onBlur={() => {
                        const n = parseRupiah(r.price);
                        if (n !== null) setRow(i, { price: n.toLocaleString("id-ID") });
                      }}
                      className="w-32 text-right tabular-nums"
                    />
                    <button
                      type="button"
                      title="Hapus baris"
                      disabled={rows.length === 1}
                      onClick={() => setRows(rows.filter((_, idx) => idx !== i))}
                      className="px-1 text-slate-400 hover:text-red-600 disabled:invisible"
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>
              <p className="mt-1 text-xs text-slate-500">Baris kosong diabaikan. Barang bisa ditambah atau diubah nanti.</p>
            </div>
            {invalid && <p className="text-xs text-red-600">Setiap barang wajib punya nama dan harga.</p>}
            {duplicate && name.trim() && (
              <p className="text-xs text-red-600">
                Toko &quot;{storeLabel(duplicate.name, duplicate.applicationName)}&quot; sudah ada. Pilih aplikasi lain atau ubah nama toko.
              </p>
            )}
            <Button type="submit" className="w-full" disabled={saving || !name.trim() || invalid || !!duplicate}>
              {saving ? "Menyimpan…" : `Simpan toko${filled.length ? ` (${filled.length} barang)` : ""}`}
            </Button>
          </form>
        </Card>
        </div>
        )}
      </div>
    </>
  );
}
