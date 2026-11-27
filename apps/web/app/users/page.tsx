"use client";

import { useState } from "react";
import { SearchSelect } from "@/components/search-select";
import { Alert, Button, Card, Empty, Field, Input, PageHeader, cx } from "@/components/ui";
import { api, type Member, type Role } from "@/lib/api";
import { ROLE_LABEL, useAuth } from "@/lib/auth";
import { formatDateTime } from "@/lib/format";
import { useAsync } from "@/lib/use-async";

type AssignableRole = Exclude<Role, "owner">;
const ROLE_OPTIONS: { value: AssignableRole; label: string; hint: string }[] = [
  { value: "admin", label: "Admin", hint: "akses penuh" },
  { value: "user", label: "User", hint: "input & hapus transaksi" },
  { value: "guest", label: "Guest", hint: "lihat dashboard & transaksi" },
];

const ROLE_STYLE: Record<Role, string> = {
  owner: "bg-violet-100 text-violet-800",
  admin: "bg-brand-100 text-brand-700",
  user: "bg-emerald-100 text-emerald-800",
  guest: "bg-slate-100 text-slate-600",
};

export default function UsersPage() {
  const { me } = useAuth();
  const { data, error, reload } = useAsync(() => api.members(), []);
  const [message, setMessage] = useState<{ tone: "error" | "success"; text: string } | null>(null);

  async function run(fn: () => Promise<unknown>, success?: string) {
    setMessage(null);
    try {
      await fn();
      await reload();
      if (success) setMessage({ tone: "success", text: success });
    } catch (e) {
      setMessage({ tone: "error", text: (e as Error).message });
    }
  }

  return (
    <>
      <PageHeader title="User" subtitle={`Anggota group ${me?.activeGroup?.name ?? ""} beserta role-nya`} />
      {message && <div className="mb-4"><Alert tone={message.tone}>{message.text}</Alert></div>}
      <div className="grid gap-4 lg:grid-cols-[1fr_340px]">
        <Card title={`Anggota${data ? ` (${data.length})` : ""}`}>
          {error && <Alert tone="error">{error.message}</Alert>}
          {data && data.length === 0 && <Empty>Belum ada anggota.</Empty>}
          {data && data.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[560px] text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-left text-xs text-slate-500">
                    <th className="py-2 font-medium">Username</th>
                    <th className="w-52 py-2 font-medium">Role</th>
                    <th className="py-2 font-medium">Login terakhir</th>
                    <th className="py-2 text-right font-medium">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.map((m) => (
                    <MemberRow key={m.userId} member={m} isSelf={m.userId === me?.user.id} run={run} />
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
        <AddMemberCard run={run} />
      </div>
      <Card title="Hak akses role" className="mt-4">
        <ul className="grid gap-2 text-sm text-slate-600 sm:grid-cols-2">
          <li><strong>Owner</strong> — pembuat group; akses penuh dan satu-satunya yang dapat membuat group.</li>
          <li><strong>Admin</strong> — akses penuh, termasuk menu User, toko, aplikasi, peserta, dan membuka kembali transaksi final.</li>
          <li><strong>User</strong> — melihat semua menu kecuali User; hanya dapat input, ubah, dan hapus transaksi.</li>
          <li><strong>Guest</strong> — hanya melihat Dashboard dan Transaksi.</li>
        </ul>
      </Card>
    </>
  );
}

function MemberRow({ member, isSelf, run }: { member: Member; isSelf: boolean; run: (fn: () => Promise<unknown>, success?: string) => Promise<void> }) {
  const [resetting, setResetting] = useState(false);
  const [password, setPassword] = useState("");
  const locked = member.role === "owner" || isSelf;

  return (
    <tr className="align-top">
      <td className="py-2">
        <span className="font-medium">{member.username}</span>
        {isSelf && <span className="ml-1.5 text-xs text-slate-400">(Anda)</span>}
      </td>
      <td className="py-2">
        {locked ? (
          <span className={cx("inline-flex rounded-full px-2 py-0.5 text-xs font-medium", ROLE_STYLE[member.role])}>{ROLE_LABEL[member.role]}</span>
        ) : (
          <SearchSelect
            aria-label={`Role ${member.username}`}
            value={member.role}
            onChange={(v) => v !== member.role && run(() => api.updateMemberRole(member.userId, v as AssignableRole), `Role ${member.username} diubah menjadi ${ROLE_LABEL[v as Role]}`)}
            options={ROLE_OPTIONS}
          />
        )}
      </td>
      <td className="py-2 text-slate-500">{member.lastLoginAt ? formatDateTime(member.lastLoginAt) : "—"}</td>
      <td className="py-2 text-right">
        {!locked && !resetting && (
          <div className="inline-flex gap-1">
            <Button variant="ghost" onClick={() => setResetting(true)}>Reset password</Button>
            <Button
              variant="ghost"
              className="text-red-600 hover:bg-red-50"
              onClick={() => confirm(`Keluarkan ${member.username} dari group ini?`) && run(() => api.removeMember(member.userId), `${member.username} dikeluarkan dari group`)}
            >
              Keluarkan
            </Button>
          </div>
        )}
        {resetting && (
          <form
            className="inline-flex gap-1"
            onSubmit={async (e) => {
              e.preventDefault();
              await run(() => api.resetMemberPassword(member.userId, password), `Password ${member.username} direset`);
              setResetting(false);
              setPassword("");
            }}
          >
            <Input type="password" autoComplete="new-password" placeholder="Password baru" value={password} onChange={(e) => setPassword(e.target.value)} className="w-36" autoFocus />
            <Button type="submit" variant="secondary" disabled={password.length < 4}>Simpan</Button>
            <Button type="button" variant="ghost" onClick={() => setResetting(false)}>Batal</Button>
          </form>
        )}
      </td>
    </tr>
  );
}

/** Add an existing account (picked from a searchable list) or create a new one. */
function AddMemberCard({ run }: { run: (fn: () => Promise<unknown>, success?: string) => Promise<void> }) {
  const [mode, setMode] = useState<"existing" | "new">("existing");
  const [selected, setSelected] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<AssignableRole>("user");
  const { data: candidates, reload: reloadCandidates } = useAsync(() => api.memberCandidates(), []);

  const target = mode === "existing" ? selected : username.trim();
  const valid = mode === "existing" ? !!selected : username.trim().length >= 3 && password.length >= 4;

  return (
    <Card title="Tambah anggota">
      <div className="mb-3 grid grid-cols-2 rounded-md bg-slate-100 p-0.5 text-sm" role="tablist">
        {(
          [
            ["existing", "User yang sudah ada"],
            ["new", "Buat user baru"],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            type="button"
            role="tab"
            aria-selected={mode === value}
            onClick={() => setMode(value)}
            className={cx("rounded px-2 py-1.5 font-medium", mode === value ? "bg-white text-slate-800 shadow-sm" : "text-slate-500 hover:text-slate-700")}
          >
            {label}
          </button>
        ))}
      </div>
      <form
        className="space-y-3"
        onSubmit={async (e) => {
          e.preventDefault();
          let added = false;
          await run(
            async () => {
              await api.addMember({ username: target, password: mode === "new" ? password : undefined, role });
              added = true;
            },
            `${target} ditambahkan sebagai ${ROLE_LABEL[role]}`,
          );
          if (added) {
            setSelected("");
            setUsername("");
            setPassword("");
            await reloadCandidates();
          }
        }}
      >
        {mode === "existing" ? (
          <Field label="User" hint="Akun yang sudah terdaftar dan belum menjadi anggota group ini">
            <SearchSelect
              aria-label="Pilih user"
              value={selected}
              onChange={setSelected}
              placeholder={candidates?.length === 0 ? "Tidak ada user lain" : "— pilih user —"}
              searchPlaceholder="Cari username…"
              options={(candidates ?? []).map((u) => ({ value: u.username, label: u.username }))}
            />
          </Field>
        ) : (
          <>
            <Field label="Username" hint="Huruf, angka, titik, minus, garis bawah (3–50 karakter)">
              <Input value={username} maxLength={50} autoComplete="off" onChange={(e) => setUsername(e.target.value)} placeholder="mis. farly" />
            </Field>
            <Field label="Password" hint="Minimal 4 karakter">
              <Input type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
            </Field>
          </>
        )}
        <Field label="Role">
          <SearchSelect aria-label="Role anggota baru" value={role} onChange={(v) => setRole(v as AssignableRole)} options={ROLE_OPTIONS} />
        </Field>
        <Button type="submit" className="w-full" disabled={!valid}>
          {mode === "existing" ? "Tambahkan ke group" : "Buat user & tambahkan"}
        </Button>
      </form>
    </Card>
  );
}
