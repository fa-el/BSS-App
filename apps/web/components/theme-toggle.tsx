"use client";

import { useTheme, type ThemePref } from "@/lib/theme";
import { cx } from "./ui";

const OPTIONS: { value: ThemePref; label: string; icon: string }[] = [
  { value: "light", label: "Terang", icon: "☀" },
  { value: "dark", label: "Gelap", icon: "☾" },
  { value: "system", label: "Ikuti sistem", icon: "◐" },
];

/** Segmented control: light / dark / follow OS. */
export function ThemeToggle({ compact = false, className }: { compact?: boolean; className?: string }) {
  const { pref, setPref } = useTheme();
  return (
    <div role="radiogroup" aria-label="Tema tampilan" className={cx("inline-flex rounded-md bg-slate-100 p-0.5 text-xs", className)}>
      {OPTIONS.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={pref === o.value}
          title={o.label}
          onClick={() => setPref(o.value)}
          className={cx(
            "flex items-center gap-1 rounded px-2 py-1 font-medium transition-colors",
            pref === o.value ? "bg-white text-slate-800 shadow-sm" : "text-slate-500 hover:text-slate-700",
          )}
        >
          <span aria-hidden>{o.icon}</span>
          {!compact && o.label}
        </button>
      ))}
    </div>
  );
}
