"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Alert, Button, Field, Input } from "@/components/ui";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useAsync } from "@/lib/use-async";

export default function RegisterPage() {
  const router = useRouter();
  const { me, setMe } = useAuth();
  const { data: registration } = useAsync(() => api.registration(), []);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // a new account has no group yet: continue to the group page to create one
  useEffect(() => {
    if (me) router.replace(me.activeGroup ? "/" : "/groups");
  }, [me, router]);

  const mismatch = confirm.length > 0 && password !== confirm;

  return (
    <div className="mx-auto mt-16 max-w-sm">
      <div className="mb-6 text-center">
        <p className="text-3xl font-bold tracking-tight text-brand-700">BSS</p>
        <p className="mt-1 text-sm text-slate-500">Daftar akun baru</p>
      </div>
      {registration && !registration.enabled ? (
        <Alert tone="warning" title="Pendaftaran ditutup">Minta admin atau owner group untuk membuatkan akun.</Alert>
      ) : (
        <form
          className="space-y-4 rounded-lg border border-slate-200 bg-white p-6 shadow-sm"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            setError(null);
            try {
              setMe(await api.register(username.trim(), password));
            } catch (err) {
              setError((err as Error).message);
              setBusy(false);
            }
          }}
        >
          {error && <Alert tone="error">{error}</Alert>}
          <Alert tone="info">Akun yang mendaftar sendiri menjadi <strong>owner</strong> dan dapat membuat group sendiri.</Alert>
          <Field label="Username" hint="3–50 karakter: huruf, angka, titik, minus, garis bawah">
            <Input autoFocus autoComplete="username" maxLength={50} value={username} onChange={(e) => setUsername(e.target.value)} required />
          </Field>
          <Field label="Password" hint="Minimal 4 karakter">
            <Input type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
          </Field>
          <Field label="Ulangi password">
            <Input type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} required />
          </Field>
          {mismatch && <p className="text-xs text-red-600">Password tidak sama.</p>}
          <Button type="submit" className="w-full" disabled={busy || username.trim().length < 3 || password.length < 4 || password !== confirm}>
            {busy ? "Mendaftar…" : "Daftar"}
          </Button>
        </form>
      )}
      <p className="mt-4 text-center text-sm text-slate-600">
        Sudah punya akun?{" "}
        <Link href="/login" className="font-medium text-brand-600 hover:underline">Masuk</Link>
      </p>
    </div>
  );
}
