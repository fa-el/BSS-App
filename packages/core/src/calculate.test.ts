import { describe, expect, test } from "bun:test";
import { calculate, roundDiv, type CalcInput } from "./calculate";
import { MARLAN_FINAL_PRICE, MARLAN_ITEMS, MARLAN_PARKING, MARLAN_PARTICIPANTS } from "./fixtures";

function marlanInput(overrides: Partial<CalcInput> = {}): CalcInput {
  const participants = MARLAN_PARTICIPANTS.map((name, i) => ({ id: i + 1, name }));
  const idOf = new Map(participants.map((p) => [p.name, p.id]));
  return {
    participants,
    items: MARLAN_ITEMS.map((item, i) => ({
      id: i + 1,
      name: item.name,
      unitPrice: item.unitPrice,
      quantities: Object.fromEntries(Object.entries(item.quantities).map(([n, q]) => [idOf.get(n as never)!, q])),
    })),
    finalPrice: MARLAN_FINAL_PRICE,
    parkingAmount: MARLAN_PARKING,
    ...overrides,
  };
}

describe("roundDiv (Excel ROUND)", () => {
  test("rounds half away from zero", () => {
    expect(roundDiv(5, 2)).toBe(3);
    expect(roundDiv(-5, 2)).toBe(-3);
    expect(roundDiv(7, 3)).toBe(2);
    expect(roundDiv(-7, 3)).toBe(-2);
    expect(roundDiv(1, 3)).toBe(0);
    expect(Object.is(roundDiv(-1, 3), 0)).toBe(true);
  });
});

describe("Marlan reference data", () => {
  const r = calculate(marlanInput());
  const by = (name: string) => r.participants.find((p) => p.name === name)!;

  test("totals", () => {
    expect(r.totalItemAmount).toBe(131000);
    expect(r.promoParking).toBe(36300);
    expect(r.totalPromoAllocation).toBe(36300);
    expect(r.totalFinalAmount).toBe(94700);
    expect(r.expectedFinalAmount).toBe(94700);
    expect(r.reconciliationDifference).toBe(0);
    expect(r.totalRoundedPercentage).toBe(100);
    expect(r.isReconciled).toBe(true);
    expect(r.issues).toEqual([]);
  });

  test.each([
    ["Ai", 28000, 21.3740458, 21, 7623, 20377],
    ["Calvien", 24500, 18.70229008, 19, 6897, 17603],
    ["Patris", 28500, 21.75572519, 22, 7986, 20514],
    ["Bende", 25500, 19.46564885, 19, 6897, 18603],
    ["Echa", 24500, 18.70229008, 19, 6897, 17603],
  ])("%s", (name, subtotal, pct, rounded, alloc, final) => {
    const p = by(name);
    expect(p.subtotal).toBe(subtotal);
    expect(p.percentage).toBeCloseTo(pct, 7);
    expect(p.roundedPercentage).toBe(rounded);
    expect(p.promoAllocation).toBe(alloc);
    expect(p.finalAmount).toBe(final);
  });

  test("participants without orders pay zero", () => {
    for (const name of ["Iva", "Christy", "Tiso", "Ge", "Ijah", "Bill", "Petrina", "Olan", "Priska"]) {
      expect(by(name)).toMatchObject({ subtotal: 0, percentage: 0, roundedPercentage: 0, promoAllocation: 0, finalAmount: 0 });
    }
  });

  test("item summaries match T2:U12", () => {
    expect(r.items.map((i) => [i.totalQuantity, i.subtotal])).toEqual([
      [4, 68000], [1, 16000], [0, 0], [0, 0], [0, 0], [4, 12000], [5, 15000], [4, 10000], [0, 0], [4, 10000], [0, 0],
    ]);
  });
});

describe("edge cases", () => {
  const people = [1, 2, 3].map((id) => ({ id, name: `P${id}` }));

  test("zero total does not divide by zero and is invalid", () => {
    const r = calculate({ participants: people, items: [{ id: 1, name: "x", unitPrice: 1000, quantities: {} }], finalPrice: 0, parkingAmount: 0 });
    expect(r.isValid).toBe(false);
    expect(r.issues.map((i) => i.code)).toEqual(["ZERO_TOTAL"]);
    expect(r.participants.every((p) => p.percentage === 0 && p.finalAmount === 0)).toBe(true);
  });

  test("rounded percentages not summing to 100 surface a reconciliation difference", () => {
    // three equal shares → 33.33% each → 33 × 3 = 99%
    const r = calculate({
      participants: people,
      items: [{ id: 1, name: "x", unitPrice: 10000, quantities: { 1: 1, 2: 1, 3: 1 } }],
      finalPrice: 20000,
      parkingAmount: 1000,
    });
    expect(r.promoParking).toBe(9000);
    expect(r.totalRoundedPercentage).toBe(99);
    expect(r.participants.map((p) => p.promoAllocation)).toEqual([2970, 2970, 2970]);
    expect(r.totalFinalAmount).toBe(21090);
    expect(r.reconciliationDifference).toBe(90);
    expect(r.isReconciled).toBe(false);
    expect(r.issues.map((i) => i.code)).toEqual(["ROUNDING_NOT_100", "RECONCILIATION_MISMATCH"]);
  });

  test("negative promo is flagged as blocking", () => {
    const r = calculate({
      participants: people,
      items: [{ id: 1, name: "x", unitPrice: 10000, quantities: { 1: 1 } }],
      finalPrice: 10000,
      parkingAmount: 2000,
    });
    expect(r.promoParking).toBe(-2000);
    expect(r.participants[0]!.finalAmount).toBe(12000);
    expect(r.issues.find((i) => i.code === "NEGATIVE_PROMO")?.blocking).toBe(true);
  });

  test("fractional allocations are rounded half away from zero", () => {
    // promo 1.005 × 50% = 502.5 → 503
    const r = calculate({
      participants: people.slice(0, 2),
      items: [{ id: 1, name: "x", unitPrice: 5000, quantities: { 1: 1, 2: 1 } }],
      finalPrice: 8995,
      parkingAmount: 0,
    });
    expect(r.promoParking).toBe(1005);
    expect(r.participants.map((p) => p.promoAllocation)).toEqual([503, 503]);
    expect(r.participants.map((p) => p.finalAmount)).toEqual([4497, 4497]);
    expect(r.reconciliationDifference).toBe(-1);
  });

  test("rejects non-integer money", () => {
    expect(() => calculate({ participants: people, items: [], finalPrice: 1.5, parkingAmount: 0 })).toThrow();
    expect(() => calculate({ participants: people, items: [{ id: 1, name: "x", unitPrice: 100, quantities: { 1: -1 } }], finalPrice: 0, parkingAmount: 0 })).toThrow();
  });
});
