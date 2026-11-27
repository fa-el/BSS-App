"use client";

import { useState } from "react";
import { Alert, Button, Card, Field, Input, PageHeader } from "@/components/ui";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";

export default function AccountPage() {
  const { me } = useAuth();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [message, setMessage] = useState<{ tone: "error" | "success"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const mismatch = confirm.length > 0 && next !== confirm;

  return (
    <>
      <PageHeader title="Ganti password" subtitle={me ? `Akun: ${me.user.username}` : undefined} />
      <div className="max-w-md">
        <Card>
          <form
            className="space-y-3"
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              setMessage(null);
              try {
                await api.changePassword(current, next);
                setCurrent("");
                setNext("");
                setConfirm("");
                setMessage({ tone: "success", text: "Password berhasil diganti. Sesi di perangkat lain telah dikeluarkan." });
              } catch (err) {
                setMessage({ tone: "error", text: (err as Error).message });
              } finally {
                setBusy(false);
              }
            }}
          >
            {message && <Alert tone={message.tone}>{message.text}</Alert>}
            <Field label="Password lama">
              <Input type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} required />
            </Field>
            <Field label="Password baru" hint="Minimal 4 karakter">
              <Input type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} required />
            </Field>
            <Field label="Ulangi password baru">
              <Input type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} required />
            </Field>
            {mismatch && <p className="text-xs text-red-600">Password baru tidak sama.</p>}
            <Button type="submit" className="w-full" disabled={busy || !current || next.length < 4 || next !== confirm}>Simpan password</Button>
          </form>
        </Card>
      </div>
    </>
  );
}
