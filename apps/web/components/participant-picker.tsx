"use client";

import { useMemo, useState } from "react";
import type { Participant } from "@/lib/api";
import { Input, cx } from "./ui";

export function ParticipantPicker({
  participants,
  selected,
  onChange,
  disabledIds = [],
}: {
  participants: Participant[];
  selected: number[];
  onChange: (ids: number[]) => void;
  disabledIds?: number[];
}) {
  const [q, setQ] = useState("");
  const visible = useMemo(() => participants.filter((p) => p.name.toLowerCase().includes(q.toLowerCase())), [participants, q]);
  const selectable = visible.filter((p) => !disabledIds.includes(p.id));
  const toggle = (id: number) => onChange(selected.includes(id) ? selected.filter((s) => s !== id) : [...selected, id]);

  return (
    <div className="space-y-2">
      <div className="flex gap-2">
        <Input placeholder="Cari peserta…" value={q} onChange={(e) => setQ(e.target.value)} />
        <button type="button" className="whitespace-nowrap text-xs text-brand-600 hover:underline" onClick={() => onChange([...new Set([...selected, ...selectable.map((p) => p.id)])])}>
          Pilih semua
        </button>
        <button type="button" className="text-xs text-slate-500 hover:underline" onClick={() => onChange([])}>
          Kosongkan
        </button>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {visible.map((p) => {
          const disabled = disabledIds.includes(p.id);
          const on = selected.includes(p.id) || disabled;
          return (
            <button
              key={p.id}
              type="button"
              disabled={disabled}
              onClick={() => toggle(p.id)}
              className={cx(
                "rounded-full border px-3 py-1 text-sm transition-colors",
                disabled && "cursor-default border-slate-200 bg-slate-100 text-slate-400",
                !disabled && on && "border-brand-500 bg-brand-50 text-brand-700",
                !disabled && !on && "border-slate-300 bg-white text-slate-600 hover:border-slate-400",
              )}
            >
              {on && !disabled ? "✓ " : ""}
              {p.name}
            </button>
          );
        })}
        {visible.length === 0 && <p className="text-sm text-slate-500">Tidak ada peserta aktif.</p>}
      </div>
    </div>
  );
}
