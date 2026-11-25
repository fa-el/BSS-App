export { formatRupiah, formatPercent } from "@bss/core";

export function formatDate(value: string) {
  const d = new Date(value.length === 10 ? `${value}T00:00:00` : value);
  return d.toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric" });
}

export function formatDateTime(value: string) {
  return new Date(value).toLocaleString("id-ID", { dateStyle: "medium", timeStyle: "short" });
}

export function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Parse "91.700", "91700", "Rp 91.700" → 91700. Returns null when empty/invalid. */
export function parseRupiah(input: string): number | null {
  const digits = input.replace(/[^\d]/g, "");
  if (!digits) return null;
  const n = Number(digits);
  return Number.isSafeInteger(n) ? n : null;
}

/** "Fore · Grab" — store name with its ordering app, when it has one. */
export function storeLabel(name: string, applicationName?: string | null) {
  return applicationName ? `${name} · ${applicationName}` : name;
}
