"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { cx } from "./ui";

export interface SelectOption {
  value: string;
  label: string;
  /** secondary text shown on the right, also searchable */
  hint?: string;
}

/**
 * Select with a search box. Values are strings; "" means nothing selected.
 * Keyboard: ↑/↓ to move, Enter to pick, Esc to close.
 */
export function SearchSelect({
  options,
  value,
  onChange,
  placeholder = "— pilih —",
  searchPlaceholder = "Cari…",
  className,
  disabled,
  "aria-label": ariaLabel,
}: {
  options: SelectOption[];
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  searchPlaceholder?: string;
  className?: string;
  disabled?: boolean;
  "aria-label"?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const listId = useId();

  const selected = options.find((o) => o.value === value);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter((o) => `${o.label} ${o.hint ?? ""}`.toLowerCase().includes(q));
  }, [options, query]);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  useEffect(() => {
    if (open) {
      setQuery("");
      setActive(Math.max(0, options.findIndex((o) => o.value === value)));
    }
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => setActive(0), [query]);
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active, open]);

  function pick(option: SelectOption) {
    onChange(option.value);
    setOpen(false);
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((a) => Math.min(filtered.length - 1, a + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(0, a - 1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      const option = filtered[active];
      if (option) pick(option);
    } else if (e.key === "Escape") {
      e.preventDefault();
      setOpen(false);
    }
  }

  return (
    <div ref={rootRef} className={cx("relative", className ?? "w-full")}>
      <button
        type="button"
        disabled={disabled}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => setOpen(!open)}
        onKeyDown={(e) => {
          if (!open && (e.key === "ArrowDown" || e.key === "Enter")) {
            e.preventDefault();
            setOpen(true);
          }
        }}
        className="flex w-full items-center justify-between gap-2 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-left text-sm outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100 disabled:bg-slate-100 disabled:text-slate-500"
      >
        <span className={cx("truncate", !selected && "text-slate-400")}>
          {selected ? selected.label : placeholder}
          {selected?.hint && <span className="ml-1.5 text-xs text-slate-400">{selected.hint}</span>}
        </span>
        <span className="text-xs text-slate-400" aria-hidden>▾</span>
      </button>
      {open && (
        <div className="absolute z-40 mt-1 w-full min-w-56 rounded-md border border-slate-200 bg-white shadow-lg">
          <div className="border-b border-slate-100 p-1.5">
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={onKeyDown}
              placeholder={searchPlaceholder}
              role="combobox"
              aria-controls={listId}
              aria-expanded
              aria-activedescendant={filtered[active] ? `${listId}-${active}` : undefined}
              className="w-full rounded border border-slate-200 px-2 py-1 text-sm outline-none focus:border-brand-500"
            />
          </div>
          <ul ref={listRef} id={listId} role="listbox" className="max-h-64 overflow-y-auto py-1">
            {filtered.map((o, i) => (
              <li
                key={o.value}
                id={`${listId}-${i}`}
                data-index={i}
                role="option"
                aria-selected={o.value === value}
                onMouseEnter={() => setActive(i)}
                onMouseDown={(e) => {
                  e.preventDefault();
                  pick(o);
                }}
                className={cx(
                  "flex cursor-pointer items-center justify-between gap-3 px-2.5 py-1.5 text-sm",
                  i === active && "bg-brand-50",
                  o.value === value && "font-medium text-brand-700",
                )}
              >
                <span className="truncate">{o.label}</span>
                {o.hint && <span className="shrink-0 text-xs text-slate-400">{o.hint}</span>}
              </li>
            ))}
            {filtered.length === 0 && <li className="px-2.5 py-2 text-sm text-slate-400">Tidak ditemukan</li>}
          </ul>
        </div>
      )}
    </div>
  );
}
