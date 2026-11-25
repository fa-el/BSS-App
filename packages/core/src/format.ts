export function formatRupiah(value: number): string {
  const sign = value < 0 ? "-" : "";
  return `${sign}Rp${Math.abs(value).toLocaleString("id-ID")}`;
}

export function formatPercent(value: number, digits = 2): string {
  return `${value.toLocaleString("id-ID", { minimumFractionDigits: digits, maximumFractionDigits: digits })}%`;
}
