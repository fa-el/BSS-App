"use client";

import { useEffect, useId, useState } from "react";
import { api, type PaymentInfo } from "@/lib/api";
import { useAsync } from "@/lib/use-async";
import { Button, Card, Field, Input } from "./ui";

/**
 * Where participants should send their share. Editable regardless of status (it does not
 * affect the calculation). Previously used destinations are offered as suggestions.
 */
export function PaymentInfoCard({
  transactionId,
  value,
  onSaved,
  onError,
  layout = "row",
  readOnly = false,
}: {
  /** show the values without inputs (guests, deleted transactions) */
  readOnly?: boolean;
  /** "row": fields and button on one line (full-width pages); "stack": button below (half-width columns) */
  layout?: "row" | "stack";
  transactionId: number;
  value: PaymentInfo;
  onSaved: (info: PaymentInfo) => void;
  onError: (message: string) => void;
}) {
  const [paymentTo, setPaymentTo] = useState(value.paymentTo ?? "");
  const [paymentAccount, setPaymentAccount] = useState(value.paymentAccount ?? "");
  const [busy, setBusy] = useState(false);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const { data: recent } = useAsync(() => api.recentPaymentInfo(), []);
  const listId = useId();

  useEffect(() => {
    setPaymentTo(value.paymentTo ?? "");
    setPaymentAccount(value.paymentAccount ?? "");
  }, [value.paymentTo, value.paymentAccount]);

  const dirty = paymentTo.trim() !== (value.paymentTo ?? "") || paymentAccount.trim() !== (value.paymentAccount ?? "");

  if (readOnly) {
    return (
      <Card title="Info pembayaran">
        <dl className="grid gap-3 text-sm sm:grid-cols-2">
          <div><dt className="text-xs text-slate-500">Dibayar ke</dt><dd>{value.paymentTo ?? "—"}</dd></div>
          <div><dt className="text-xs text-slate-500">No. rekening / No. HP</dt><dd>{value.paymentAccount ?? "—"}</dd></div>
        </dl>
      </Card>
    );
  }

  return (
    <Card title="Info pembayaran">
      <form
        className={layout === "row" ? "grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end" : "grid gap-3 sm:grid-cols-2"}
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          try {
            const info = await api.savePaymentInfo(transactionId, { paymentTo: paymentTo.trim() || null, paymentAccount: paymentAccount.trim() || null });
            onSaved(info);
            setSavedAt(Date.now());
          } catch (err) {
            onError((err as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        <Field label="Dibayar ke" hint="Nama + metode, mis. Farly OVO atau Farly BCA">
          <Input
            list={listId}
            maxLength={150}
            value={paymentTo}
            placeholder="mis. Farly OVO"
            onChange={(e) => {
              setPaymentTo(e.target.value);
              // picking a suggestion also fills its account number
              const match = recent?.find((r) => r.paymentTo === e.target.value);
              if (match?.paymentAccount && !paymentAccount) setPaymentAccount(match.paymentAccount);
            }}
          />
          <datalist id={listId}>
            {recent?.map((r) => (
              <option key={`${r.paymentTo}|${r.paymentAccount}`} value={r.paymentTo ?? ""}>
                {r.paymentAccount ?? ""}
              </option>
            ))}
          </datalist>
        </Field>
        <Field label="No. rekening / No. HP" hint="No. HP untuk OVO, GoPay, DANA, dll.">
          <Input maxLength={100} inputMode="tel" value={paymentAccount} placeholder="mis. 0812 3456 7890" onChange={(e) => setPaymentAccount(e.target.value)} />
        </Field>
        <div className={layout === "stack" ? "flex justify-end sm:col-span-2" : undefined}>
          <Button type="submit" variant="secondary" disabled={busy || !dirty}>
            {busy ? "Menyimpan…" : dirty ? "Simpan" : savedAt ? "✓ Tersimpan" : "Tersimpan"}
          </Button>
        </div>
      </form>
    </Card>
  );
}
