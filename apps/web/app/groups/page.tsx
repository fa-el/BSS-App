"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Alert, Button, Card, Field, Input, PageHeader, cx } from "@/components/ui";
import { api } from "@/lib/api";
import { ROLE_LABEL, useAuth } from "@/lib/auth";

export default function GroupsPage() {
  const router = useRouter();
  const { me, setMe } = useAuth();
  const [name, setName] = useState("");
  const [rename, setRename] = useState(me?.activeGroup?.name ?? "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!me) return null;

  async function run(fn: () => Promise<typeof me>, goHome = true) {
    setBusy(true);
    setError(null);
    try {
      const m = await fn();
      setMe(m);
      if (goHome) router.push("/");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader title="Group" subtitle="Transaksi dan peserta dipisah per group. Pilih group yang ingin dipakai." />
      {error && <div className="mb-4"><Alert tone="error">{error}</Alert></div>}
      <div className="grid gap-4 lg:grid-cols-[1fr_360px]">
        <Card title="Group saya">
          {me.groups.length === 0 ? (
            <Alert tone="warning" title="Belum tergabung di group mana pun">
              {me.user.isOwner ? "Buat group baru di samping untuk mulai mencatat transaksi." : "Minta admin atau owner group untuk menambahkan akun Anda."}
            </Alert>
          ) : (
            <ul className="divide-y divide-slate-100">
              {me.groups.map((g) => {
                const active = g.id === me.activeGroup?.id;
                return (
                  <li key={g.id} className="flex items-center justify-between gap-3 py-2.5">
                    <span className={cx("font-medium", active && "text-brand-700")}>
                      {g.name}
                      <span className="ml-2 rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-600">{ROLE_LABEL[g.role]}</span>
                    </span>
                    {active ? (
                      <span className="text-xs font-medium text-emerald-700">✓ Aktif</span>
                    ) : (
                      <Button variant="secondary" disabled={busy} onClick={() => run(() => api.selectGroup(g.id))}>Pilih</Button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
        <div className="space-y-4">
          {me.user.isOwner && (
            <Card title="Buat group baru">
              <form
                className="space-y-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (name.trim()) void run(() => api.createGroup(name.trim()));
                }}
              >
                <Field label="Nama group" hint="Anda otomatis menjadi owner group ini.">
                  <Input value={name} maxLength={100} onChange={(e) => setName(e.target.value)} placeholder="mis. SIMRS" />
                </Field>
                <Button type="submit" className="w-full" disabled={busy || !name.trim()}>Buat group</Button>
              </form>
            </Card>
          )}
          {me.activeGroup?.role === "owner" && (
            <Card title="Ganti nama group aktif">
              <form
                className="flex gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (rename.trim()) void run(() => api.renameGroup(rename.trim()), false);
                }}
              >
                <Input value={rename} maxLength={100} onChange={(e) => setRename(e.target.value)} />
                <Button type="submit" variant="secondary" disabled={busy || !rename.trim() || rename.trim() === me.activeGroup.name}>Simpan</Button>
              </form>
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
