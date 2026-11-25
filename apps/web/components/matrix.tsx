"use client";

import { calculate } from "@bss/core";
import { useEffect, useMemo, useRef, useState } from "react";
import { api, type Result, type TransactionDetail } from "@/lib/api";
import { formatRupiah, parseRupiah } from "@/lib/format";
import { StoreItemPicker } from "./store-item-picker";
import { Button, Input, cx } from "./ui";

type Key = `${number}:${number}`; // itemId:transactionParticipantId
const key = (itemId: number, tpId: number): Key => `${itemId}:${tpId}`;

function toQuantities(detail: TransactionDetail) {
  const map = new Map<Key, number>();
  for (const item of detail.items) for (const [tp, q] of Object.entries(item.quantities)) map.set(key(item.id, Number(tp)), q);
  return map;
}

export function Matrix({
  detail,
  locked,
  onSaved,
  onStructureChange,
  onError,
}: {
  detail: TransactionDetail;
  locked: boolean;
  onSaved: (result: Result) => void;
  /** items or participants changed — parent should reload the transaction */
  onStructureChange: () => Promise<void>;
  onError: (message: string) => void;
}) {
  const [qty, setQty] = useState(() => toQuantities(detail));
  const [saveState, setSaveState] = useState<"idle" | "pending" | "saving" | "error">("idle");
  const pending = useRef(new Map<Key, number>());
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const tableRef = useRef<HTMLTableElement>(null);

  // re-sync from server when the transaction is reloaded (but keep unsaved edits)
  useEffect(() => {
    const fresh = toQuantities(detail);
    for (const [k, v] of pending.current) fresh.set(k, v);
    setQty(fresh);
  }, [detail]);

  async function flush() {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    if (!pending.current.size) return;
    const batch = [...pending.current];
    pending.current = new Map();
    setSaveState("saving");
    try {
      const result = await api.saveAllocations(
        detail.id,
        batch.map(([k, quantity]) => {
          const [transactionItemId, transactionParticipantId] = k.split(":").map(Number) as [number, number];
          return { transactionItemId, transactionParticipantId, quantity };
        }),
      );
      setSaveState(pending.current.size ? "pending" : "idle");
      onSaved(result);
    } catch (e) {
      setSaveState("error");
      onError((e as Error).message);
      await onStructureChange();
    }
  }

  // flush on unmount / page leave
  useEffect(() => {
    const handler = (e: BeforeUnloadEvent) => {
      if (pending.current.size) e.preventDefault();
    };
    window.addEventListener("beforeunload", handler);
    return () => {
      window.removeEventListener("beforeunload", handler);
      void flush();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function setCell(itemId: number, tpId: number, raw: string) {
    const digits = raw.replace(/[^\d]/g, "");
    const value = digits === "" ? 0 : Math.min(Number(digits), 100000);
    const k = key(itemId, tpId);
    setQty((prev) => new Map(prev).set(k, value));
    pending.current.set(k, value);
    setSaveState("pending");
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(flush, 700);
  }

  // instant client-side preview (backend remains the source of truth)
  const preview = useMemo(
    () =>
      calculate({
        participants: detail.participants.map((p) => ({ id: p.id, name: p.name })),
        items: detail.items.map((i) => ({
          id: i.id,
          name: i.itemName,
          unitPrice: i.unitPrice,
          quantities: Object.fromEntries(detail.participants.map((p) => [p.id, qty.get(key(i.id, p.id)) ?? 0])),
        })),
        finalPrice: 0,
        parkingAmount: 0,
      }),
    [detail, qty],
  );

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>, row: number, col: number) {
    const moves: Record<string, [number, number]> = { ArrowUp: [-1, 0], ArrowDown: [1, 0], Enter: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
    const move = moves[e.key];
    if (!move) return;
    if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && e.currentTarget.value !== "") {
      const { selectionStart, value } = e.currentTarget;
      if (e.key === "ArrowLeft" && selectionStart !== 0) return;
      if (e.key === "ArrowRight" && selectionStart !== value.length) return;
    }
    const next = tableRef.current?.querySelector<HTMLInputElement>(`input[data-cell="${row + move[0]}:${col + move[1]}"]`);
    if (next) {
      e.preventDefault();
      next.focus();
      next.select();
    }
  }

  async function removeParticipant(participantId: number, name: string) {
    if (!confirm(`Lepas ${name} dari transaksi?`)) return;
    await flush();
    try {
      await api.removeParticipant(detail.id, participantId);
      await onStructureChange();
    } catch (e) {
      onError((e as Error).message);
    }
  }

  const people = detail.participants;
  const subtotalOf = new Map(preview.participants.map((p) => [p.participantId, p.subtotal]));
  const itemSummary = new Map(preview.items.map((i) => [i.itemId, i]));
  const stickyL = "sticky left-0 z-10 bg-inherit";

  return (
    <div>
      <div className="mb-2 flex items-center justify-between text-xs text-slate-500">
        <span>Baris = item, kolom = peserta, sel = kuantitas. Kosong = 0. Gunakan panah/Enter untuk berpindah sel.</span>
        {!locked && (
          <span className={cx(saveState === "error" && "text-red-600", saveState === "idle" && "text-emerald-600")}>
            {{ idle: "✓ Tersimpan", pending: "Belum disimpan…", saving: "Menyimpan…", error: "Gagal menyimpan" }[saveState]}
          </span>
        )}
      </div>
      <div className="overflow-x-auto rounded-md border border-slate-200">
        <table ref={tableRef} className="w-max border-collapse text-sm">
          <thead>
            <tr className="bg-slate-100 text-xs text-slate-600">
              <th className={cx(stickyL, "min-w-[200px] border-b border-r border-slate-200 px-2 py-2 text-left font-semibold")}>Item</th>
              <th className="min-w-[100px] border-b border-r border-slate-200 px-2 py-2 text-right font-semibold">Harga</th>
              {people.map((p) => (
                <th
                  key={p.id}
                  className={cx("group min-w-[76px] border-b border-r border-slate-200 px-1 py-2 text-center font-semibold", !subtotalOf.get(p.id) && "text-slate-400")}
                  title={p.name !== p.currentName ? `Nama master saat ini: ${p.currentName}` : undefined}
                >
                  <span className="inline-flex items-center gap-1">
                    {p.name}
                    {!locked && (
                      <button
                        type="button"
                        onClick={() => removeParticipant(p.participantId, p.name)}
                        className="hidden text-slate-400 hover:text-red-600 group-hover:inline"
                        title="Lepas peserta"
                      >
                        ×
                      </button>
                    )}
                  </span>
                </th>
              ))}
              <th className="min-w-[70px] border-b border-r border-slate-200 bg-brand-50 px-2 py-2 text-right font-semibold">Total qty</th>
              <th className="min-w-[110px] border-b border-slate-200 bg-brand-50 px-2 py-2 text-right font-semibold">Subtotal item</th>
              {!locked && <th className="border-b border-slate-200 px-1" />}
            </tr>
          </thead>
          <tbody>
            {detail.items.map((item, row) => {
              const s = itemSummary.get(item.id);
              return (
                <tr key={item.id} className="bg-white even:bg-slate-50/60">
                  <td className={cx(stickyL, "border-b border-r border-slate-200 px-1 py-0.5")}>
                    <ItemNameCell detail={detail} item={item} locked={locked} onDone={onStructureChange} onError={onError} />
                  </td>
                  <td className="border-b border-r border-slate-200 px-1 py-0.5">
                    <ItemPriceCell detail={detail} item={item} locked={locked} onDone={onStructureChange} onError={onError} />
                  </td>
                  {people.map((p, col) => {
                    const v = qty.get(key(item.id, p.id)) ?? 0;
                    return (
                      <td key={p.id} className={cx("border-b border-r border-slate-200 p-0", v > 0 && "bg-brand-50")}>
                        <input
                          data-cell={`${row}:${col}`}
                          inputMode="numeric"
                          disabled={locked}
                          value={v === 0 ? "" : String(v)}
                          placeholder="·"
                          onChange={(e) => setCell(item.id, p.id, e.target.value)}
                          onKeyDown={(e) => onKeyDown(e, row, col)}
                          onFocus={(e) => e.target.select()}
                          onBlur={() => void flush()}
                          className="h-8 w-full bg-transparent text-center tabular-nums outline-none placeholder:text-slate-300 focus:bg-white focus:ring-2 focus:ring-inset focus:ring-brand-500 disabled:text-slate-700"
                          aria-label={`${item.itemName} — ${p.name}`}
                        />
                      </td>
                    );
                  })}
                  <td className="border-b border-r border-slate-200 bg-brand-50/50 px-2 text-right tabular-nums">{s?.totalQuantity ?? 0}</td>
                  <td className="border-b border-slate-200 bg-brand-50/50 px-2 text-right tabular-nums">{formatRupiah(s?.subtotal ?? 0)}</td>
                  {!locked && (
                    <td className="border-b border-slate-200 px-1 text-center">
                      <DeleteItemButton detail={detail} itemId={item.id} name={item.itemName} onDone={onStructureChange} onError={onError} beforeDelete={flush} />
                    </td>
                  )}
                </tr>
              );
            })}
            {detail.items.length === 0 && (
              <tr>
                <td colSpan={people.length + 5} className="px-3 py-6 text-center text-slate-500">Belum ada item.</td>
              </tr>
            )}
          </tbody>
          <tfoot>
            <tr className="bg-slate-100 font-semibold">
              <td className={cx(stickyL, "border-r border-slate-200 px-2 py-2")} colSpan={1}>Subtotal per peserta</td>
              <td className="border-r border-slate-200" />
              {people.map((p) => {
                const v = subtotalOf.get(p.id) ?? 0;
                return (
                  <td key={p.id} className={cx("border-r border-slate-200 px-1 py-2 text-center tabular-nums text-xs", v === 0 && "text-slate-400")}>
                    {v === 0 ? "Rp0" : formatRupiah(v)}
                  </td>
                );
              })}
              <td className="border-r border-slate-200 bg-brand-100 px-2 text-right tabular-nums">{preview.items.reduce((s, i) => s + i.totalQuantity, 0)}</td>
              <td className="bg-brand-100 px-2 text-right tabular-nums">{formatRupiah(preview.totalItemAmount)}</td>
              {!locked && <td />}
            </tr>
          </tfoot>
        </table>
      </div>
      {!locked && detail.storeId && <AddStoreItems detail={detail} storeId={detail.storeId} onDone={onStructureChange} onError={onError} />}
      {!locked && !detail.storeId && <AddItemForm detail={detail} onDone={onStructureChange} onError={onError} />}
    </div>
  );
}

function ItemNameCell({ detail, item, locked, onDone, onError }: CellProps) {
  const [value, setValue] = useState(item.itemName);
  useEffect(() => setValue(item.itemName), [item.itemName]);
  if (locked || item.storeItemId) return <span className="block px-1.5 py-1.5">{item.itemName}</span>;
  return (
    <input
      value={value}
      maxLength={150}
      onChange={(e) => setValue(e.target.value)}
      onBlur={async () => {
        const v = value.trim();
        if (!v) return setValue(item.itemName);
        if (v === item.itemName) return;
        try {
          await api.updateItem(detail.id, item.id, { itemName: v });
          await onDone();
        } catch (e) {
          onError((e as Error).message);
          setValue(item.itemName);
        }
      }}
      className="h-8 w-full rounded bg-transparent px-1.5 outline-none focus:bg-white focus:ring-2 focus:ring-brand-500"
    />
  );
}

function ItemPriceCell({ detail, item, locked, onDone, onError }: CellProps) {
  const [value, setValue] = useState(item.unitPrice.toLocaleString("id-ID"));
  useEffect(() => setValue(item.unitPrice.toLocaleString("id-ID")), [item.unitPrice]);
  if (locked || item.storeItemId) return <span className="block px-1.5 py-1.5 text-right tabular-nums">{formatRupiah(item.unitPrice)}</span>;
  return (
    <input
      inputMode="numeric"
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onBlur={async () => {
        const n = parseRupiah(value);
        if (n === null) return setValue(item.unitPrice.toLocaleString("id-ID"));
        setValue(n.toLocaleString("id-ID"));
        if (n === item.unitPrice) return;
        try {
          await api.updateItem(detail.id, item.id, { unitPrice: n });
          await onDone();
        } catch (e) {
          onError((e as Error).message);
        }
      }}
      className="h-8 w-full rounded bg-transparent px-1.5 text-right tabular-nums outline-none focus:bg-white focus:ring-2 focus:ring-brand-500"
    />
  );
}

interface CellProps {
  detail: TransactionDetail;
  item: TransactionDetail["items"][number];
  locked: boolean;
  onDone: () => Promise<void>;
  onError: (m: string) => void;
}

function DeleteItemButton({
  detail,
  itemId,
  name,
  onDone,
  onError,
  beforeDelete,
}: {
  detail: TransactionDetail;
  itemId: number;
  name: string;
  onDone: () => Promise<void>;
  onError: (m: string) => void;
  beforeDelete: () => Promise<void>;
}) {
  return (
    <button
      type="button"
      title="Hapus item"
      className="rounded px-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
      onClick={async () => {
        if (!confirm(`Hapus item "${name}"?`)) return;
        await beforeDelete();
        try {
          await api.deleteItem(detail.id, itemId);
          await onDone();
        } catch (e) {
          onError((e as Error).message);
        }
      }}
    >
      🗑
    </button>
  );
}

function AddStoreItems({ detail, storeId, onDone, onError }: { detail: TransactionDetail; storeId: number; onDone: () => Promise<void>; onError: (m: string) => void }) {
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  const [catalog, setCatalog] = useState<Awaited<ReturnType<typeof api.store>>["items"] | null>(null);
  useEffect(() => {
    if (!open) return;
    api.store(storeId).then((s) => setCatalog(s.items.filter((i) => i.isActive)), (e) => onError((e as Error).message));
  }, [open, storeId]); // eslint-disable-line react-hooks/exhaustive-deps

  const included = detail.items.map((i) => i.storeItemId).filter((v): v is number => v !== null);
  if (!open) {
    return (
      <div className="mt-3 flex items-center gap-3">
        <Button type="button" variant="secondary" onClick={() => setOpen(true)}>+ Tambah barang dari toko</Button>
        <span className="text-xs text-slate-500">Nama & harga barang mengikuti katalog toko {detail.store?.name}.</span>
      </div>
    );
  }
  return (
    <div className="mt-3 space-y-3 rounded-md border border-slate-200 p-3">
      {catalog ? (
        catalog.length ? (
          <StoreItemPicker items={catalog} selected={selected} onChange={setSelected} disabledIds={included} />
        ) : (
          <p className="text-sm text-slate-500">Katalog toko kosong.</p>
        )
      ) : (
        <p className="text-sm text-slate-500">Memuat katalog…</p>
      )}
      <div className="flex gap-2">
        <Button
          type="button"
          disabled={busy || !selected.length}
          onClick={async () => {
            setBusy(true);
            try {
              await api.addItems(detail.id, { storeItemIds: selected });
              setSelected([]);
              setOpen(false);
              await onDone();
            } catch (e) {
              onError((e as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          Tambahkan {selected.length || ""} barang
        </Button>
        <Button type="button" variant="ghost" onClick={() => setOpen(false)}>Batal</Button>
        <a href={`/stores/${storeId}`} className="ml-auto self-center text-xs text-brand-600 hover:underline">Kelola katalog toko</a>
      </div>
    </div>
  );
}

function AddItemForm({ detail, onDone, onError }: { detail: TransactionDetail; onDone: () => Promise<void>; onError: (m: string) => void }) {
  const [name, setName] = useState("");
  const [price, setPrice] = useState("");
  const [busy, setBusy] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const unitPrice = parseRupiah(price);

  return (
    <form
      className="mt-3 flex flex-wrap items-center gap-2"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!name.trim() || unitPrice === null) return;
        setBusy(true);
        try {
          await api.addItems(detail.id, { itemName: name.trim(), unitPrice });
          setName("");
          setPrice("");
          await onDone();
          nameRef.current?.focus();
        } catch (err) {
          onError((err as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <Input ref={nameRef} placeholder="Nama item baru" value={name} onChange={(e) => setName(e.target.value)} maxLength={150} className="w-56" />
      <Input placeholder="Harga satuan" inputMode="numeric" value={price} onChange={(e) => setPrice(e.target.value)} className="w-36 text-right" />
      <Button type="submit" variant="secondary" disabled={busy || !name.trim() || unitPrice === null}>
        + Tambah item
      </Button>
    </form>
  );
}
