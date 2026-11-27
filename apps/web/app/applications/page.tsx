"use client";

import Link from "next/link";
import { useState } from "react";
import { SearchSelect } from "@/components/search-select";
import { Alert, Button, Card, Empty, Input, PageHeader, cx } from "@/components/ui";
import { api, type Application } from "@/lib/api";
import { useAsync } from "@/lib/use-async";
import { useAuth } from "@/lib/auth";

const STATUS_OPTIONS = [
  { value: "all", label: "Semua status" },
  { value: "active", label: "Aktif" },
  { value: "inactive", label: "Nonaktif" },
];

export default function ApplicationsPage() {
  const canManage = useAuth().can("manage");
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState("all");
  const { data, error, reload } = useAsync(() => api.applications({ q, active: filter === "all" ? undefined : filter === "active" }), [q, filter]);
  const [newName, setNewName] = useState("");
  const [editing, setEditing] = useState<{ id: number; name: string } | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  async function run(fn: () => Promise<unknown>) {
    setActionError(null);
    try {
      await fn();
      await reload();
    } catch (e) {
      setActionError((e as Error).message);
    }
  }

  return (
    <>
      <PageHeader title="Aplikasi" subtitle="Sumber pemesanan toko, mis. Grab, Gojek, atau aplikasi milik brand (Fore)" />
      <div className={canManage ? "grid gap-4 lg:grid-cols-[1fr_320px]" : "grid gap-4"}>
        <Card
          title="Daftar aplikasi"
          actions={
            <div className="flex gap-2">
              <Input placeholder="Cari aplikasi…" value={q} onChange={(e) => setQ(e.target.value)} className="w-44" />
              <SearchSelect options={STATUS_OPTIONS} value={filter} onChange={setFilter} className="w-36" aria-label="Filter status" />
            </div>
          }
        >
          {error && <Alert tone="error">{error.message}</Alert>}
          {actionError && <div className="mb-3"><Alert tone="error">{actionError}</Alert></div>}
          {data && data.length === 0 && <Empty>Belum ada aplikasi.</Empty>}
          {data && data.length > 0 && (
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-left text-xs text-slate-500">
                  <th className="py-2 font-medium">Nama</th>
                  <th className="py-2 font-medium">Toko</th>
                  <th className="py-2 font-medium">Status</th>
                  <th className="py-2 text-right font-medium">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.map((a: Application) => (
                  <tr key={a.id}>
                    <td className="py-2">
                      {editing?.id === a.id ? (
                        <form
                          className="flex gap-2"
                          onSubmit={(e) => {
                            e.preventDefault();
                            run(async () => {
                              await api.updateApplication(a.id, { name: editing.name });
                              setEditing(null);
                            });
                          }}
                        >
                          <Input autoFocus value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} maxLength={100} />
                          <Button type="submit">Simpan</Button>
                          <Button type="button" variant="ghost" onClick={() => setEditing(null)}>Batal</Button>
                        </form>
                      ) : (
                        <span className={cx(!a.isActive && "text-slate-400")}>{a.name}</span>
                      )}
                    </td>
                    <td className="py-2">
                      <Link href={`/stores?applicationId=${a.id}`} className="text-brand-600 hover:underline">{a.storeCount} toko</Link>
                    </td>
                    <td className="py-2">
                      <span className={cx("rounded-full px-2 py-0.5 text-xs", a.isActive ? "bg-emerald-100 text-emerald-800" : "bg-slate-100 text-slate-500")}>
                        {a.isActive ? "Aktif" : "Nonaktif"}
                      </span>
                    </td>
                    <td className="py-2 text-right">
                      {canManage && (
                      <div className="inline-flex gap-1">
                        <Button variant="ghost" onClick={() => setEditing({ id: a.id, name: a.name })}>Ubah</Button>
                        <Button variant="ghost" onClick={() => run(() => api.updateApplication(a.id, { isActive: !a.isActive }))}>
                          {a.isActive ? "Nonaktifkan" : "Aktifkan"}
                        </Button>
                      </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
        {canManage && (
        <Card title="Tambah aplikasi">
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (!newName.trim()) return;
              run(async () => {
                await api.createApplication({ name: newName.trim() });
                setNewName("");
              });
            }}
          >
            <Input placeholder="Nama aplikasi, mis. Grab" value={newName} onChange={(e) => setNewName(e.target.value)} maxLength={100} />
            <Button type="submit" className="w-full" disabled={!newName.trim()}>Tambah</Button>
          </form>
          <p className="mt-3 text-xs text-slate-500">
            Toko yang sama di aplikasi berbeda dibuat sebagai toko terpisah, karena harganya bisa berbeda.
          </p>
        </Card>
        )}
      </div>
    </>
  );
}
