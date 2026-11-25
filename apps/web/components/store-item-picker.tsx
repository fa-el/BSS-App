"use client";

import type { StoreItem } from "@/lib/api";
import { formatRupiah } from "@/lib/format";
import { cx } from "./ui";

/** Checkbox list of catalog items. `disabledIds` are shown as already included. */
export function StoreItemPicker({
  items,
  selected,
  onChange,
  disabledIds = [],
}: {
  items: StoreItem[];
  selected: number[];
  onChange: (ids: number[]) => void;
  disabledIds?: number[];
}) {
  const selectable = items.filter((i) => !disabledIds.includes(i.id));
  const toggle = (id: number) => onChange(selected.includes(id) ? selected.filter((s) => s !== id) : [...selected, id]);
  return (
    <div className="space-y-2">
      <div className="flex gap-3 text-xs">
        <button type="button" className="text-brand-600 hover:underline" onClick={() => onChange(selectable.map((i) => i.id))}>Pilih semua</button>
        <button type="button" className="text-slate-500 hover:underline" onClick={() => onChange([])}>Kosongkan</button>
      </div>
      <div className="grid gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
        {items.map((item) => {
          const included = disabledIds.includes(item.id);
          const on = included || selected.includes(item.id);
          return (
            <label
              key={item.id}
              className={cx(
                "flex cursor-pointer items-center justify-between gap-2 rounded-md border px-3 py-2 text-sm",
                included && "cursor-default border-slate-200 bg-slate-50 text-slate-400",
                !included && on && "border-brand-500 bg-brand-50",
                !included && !on && "border-slate-200 hover:border-slate-300",
              )}
            >
              <span className="flex items-center gap-2">
                <input type="checkbox" checked={on} disabled={included} onChange={() => toggle(item.id)} />
                {item.itemName}
                {included && <span className="text-xs">(sudah ada)</span>}
              </span>
              <span className="tabular-nums text-slate-600">{formatRupiah(item.unitPrice)}</span>
            </label>
          );
        })}
      </div>
    </div>
  );
}
