/**
 * Calculation engine — replicates the formulas of worksheet "Marlan" (diskon.xlsx).
 *
 *   subtotal_peserta        = Σ (harga_satuan_item × qty_peserta_item)
 *   total_harga_barang      = Σ subtotal_peserta
 *   persentase_peserta      = subtotal_peserta / total_harga_barang × 100
 *   persentase_bulat        = ROUND(persentase_peserta, 0)            (Excel: half away from zero)
 *   promo_parkir            = total_harga_barang − harga_final − parkir
 *   alokasi_promo_peserta   = ROUND(promo_parkir × persentase_bulat / 100, 0)
 *   total_pembayaran        = subtotal_peserta − alokasi_promo_peserta
 *   rekonsiliasi            = Σ total_pembayaran  vs  harga_final + parkir
 *
 * All money values are integer Rupiah. Rounding is done with integer arithmetic
 * so results never depend on floating point.
 */

export const CALCULATION_VERSION = "marlan-1";

export interface CalcParticipant {
  id: number;
  name: string;
}

export interface CalcItem {
  id: number;
  name: string;
  unitPrice: number;
  /** quantity keyed by participant id; missing = 0 */
  quantities: Record<number, number>;
}

export interface CalcInput {
  participants: CalcParticipant[];
  items: CalcItem[];
  finalPrice: number;
  parkingAmount: number;
}

export interface ParticipantResult {
  participantId: number;
  name: string;
  subtotal: number;
  /** raw percentage, 8 decimal places (stored as NUMERIC(12,8)) */
  percentage: number;
  roundedPercentage: number;
  promoAllocation: number;
  finalAmount: number;
}

export interface ItemSummary {
  itemId: number;
  name: string;
  unitPrice: number;
  totalQuantity: number;
  subtotal: number;
}

export type CalcIssueCode =
  | "ZERO_TOTAL"
  | "NEGATIVE_PROMO"
  | "ROUNDING_NOT_100"
  | "RECONCILIATION_MISMATCH";

export interface CalcIssue {
  code: CalcIssueCode;
  message: string;
  /** blocking issues prevent finalization unless explicitly acknowledged */
  blocking: boolean;
}

export interface CalcResult {
  calculationVersion: string;
  totalItemAmount: number;
  finalPrice: number;
  parkingAmount: number;
  promoParking: number;
  participants: ParticipantResult[];
  items: ItemSummary[];
  totalRoundedPercentage: number;
  totalPromoAllocation: number;
  totalFinalAmount: number;
  expectedFinalAmount: number;
  reconciliationDifference: number;
  isReconciled: boolean;
  isValid: boolean;
  issues: CalcIssue[];
}

/** Excel-compatible ROUND(numerator / denominator, 0): half away from zero. */
export function roundDiv(numerator: number, denominator: number): number {
  if (denominator === 0) throw new RangeError("division by zero");
  if (denominator < 0) {
    numerator = -numerator;
    denominator = -denominator;
  }
  const sign = numerator < 0 ? -1 : 1;
  const abs = Math.abs(numerator);
  const q = Math.floor((2 * abs + denominator) / (2 * denominator));
  return sign * q === 0 ? 0 : sign * q; // avoid -0
}

function assertInt(value: number, label: string, allowNegative = false) {
  if (!Number.isSafeInteger(value) || (!allowNegative && value < 0)) {
    throw new RangeError(`${label} harus bilangan bulat${allowNegative ? "" : " ≥ 0"}`);
  }
}

export function calculate(input: CalcInput): CalcResult {
  const { participants, items, finalPrice, parkingAmount } = input;
  assertInt(finalPrice, "Harga final");
  assertInt(parkingAmount, "Parkir");

  const subtotals = new Map<number, number>(participants.map((p) => [p.id, 0]));
  const itemSummaries: ItemSummary[] = items.map((item) => {
    assertInt(item.unitPrice, `Harga satuan "${item.name}"`);
    let totalQuantity = 0;
    for (const p of participants) {
      const qty = item.quantities[p.id] ?? 0;
      assertInt(qty, `Kuantitas "${item.name}"`);
      totalQuantity += qty;
      subtotals.set(p.id, (subtotals.get(p.id) ?? 0) + qty * item.unitPrice);
    }
    return {
      itemId: item.id,
      name: item.name,
      unitPrice: item.unitPrice,
      totalQuantity,
      subtotal: totalQuantity * item.unitPrice,
    };
  });

  const totalItemAmount = participants.reduce((sum, p) => sum + (subtotals.get(p.id) ?? 0), 0);
  const promoParking = totalItemAmount - finalPrice - parkingAmount;

  const results: ParticipantResult[] = participants.map((p) => {
    const subtotal = subtotals.get(p.id) ?? 0;
    if (totalItemAmount === 0) {
      return { participantId: p.id, name: p.name, subtotal, percentage: 0, roundedPercentage: 0, promoAllocation: 0, finalAmount: subtotal };
    }
    const percentage = Math.round((subtotal * 100 * 1e8) / totalItemAmount) / 1e8;
    const roundedPercentage = roundDiv(subtotal * 100, totalItemAmount);
    const promoAllocation = roundDiv(promoParking * roundedPercentage, 100);
    return {
      participantId: p.id,
      name: p.name,
      subtotal,
      percentage,
      roundedPercentage,
      promoAllocation,
      finalAmount: subtotal - promoAllocation,
    };
  });

  const totalRoundedPercentage = results.reduce((s, r) => s + r.roundedPercentage, 0);
  const totalPromoAllocation = results.reduce((s, r) => s + r.promoAllocation, 0);
  const totalFinalAmount = results.reduce((s, r) => s + r.finalAmount, 0);
  const expectedFinalAmount = finalPrice + parkingAmount;
  const reconciliationDifference = totalFinalAmount - expectedFinalAmount;

  const issues: CalcIssue[] = [];
  if (totalItemAmount === 0) {
    issues.push({ code: "ZERO_TOTAL", message: "Total harga barang Rp0 — isi item dan kuantitas terlebih dahulu.", blocking: true });
  } else {
    if (promoParking < 0) {
      issues.push({
        code: "NEGATIVE_PROMO",
        message: `Promo - Parkir bernilai negatif (${promoParking}). Harga final + parkir melebihi total barang; ini skenario biaya tambahan/subsidi, bukan diskon.`,
        blocking: true,
      });
    }
    if (totalRoundedPercentage !== 100) {
      issues.push({
        code: "ROUNDING_NOT_100",
        message: `Jumlah persentase bulat = ${totalRoundedPercentage}%, bukan 100%.`,
        blocking: false,
      });
    }
    if (reconciliationDifference !== 0) {
      issues.push({
        code: "RECONCILIATION_MISMATCH",
        message: `Total tagihan peserta berbeda ${reconciliationDifference} dari harga final + parkir.`,
        blocking: true,
      });
    }
  }

  return {
    calculationVersion: CALCULATION_VERSION,
    totalItemAmount,
    finalPrice,
    parkingAmount,
    promoParking,
    participants: results,
    items: itemSummaries,
    totalRoundedPercentage,
    totalPromoAllocation,
    totalFinalAmount,
    expectedFinalAmount,
    reconciliationDifference,
    isReconciled: totalItemAmount > 0 && reconciliationDifference === 0,
    isValid: totalItemAmount > 0,
    issues,
  };
}
