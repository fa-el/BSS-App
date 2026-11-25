/**
 * Reference data from worksheet "Marlan". Per-participant quantities are a
 * distribution that reproduces the stored subtotals (Ai 28.000, Calvien 24.500,
 * Patris 28.500, Bende 25.500, Echa 24.500) and the item totals in T2:U12.
 */
export const MARLAN_PARTICIPANTS = [
  "Ai", "Calvien", "Patris", "Bende", "Iva", "Christy", "Echa",
  "Tiso", "Ge", "Ijah", "Bill", "Petrina", "Olan", "Priska",
] as const;

type Name = (typeof MARLAN_PARTICIPANTS)[number];

export const MARLAN_ITEMS: { name: string; unitPrice: number; quantities: Partial<Record<Name, number>> }[] = [
  { name: "Tinutuan campur", unitPrice: 17000, quantities: { Ai: 1, Calvien: 1, Patris: 1, Bende: 1 } },
  { name: "Tinutuan biasa", unitPrice: 16000, quantities: { Echa: 1 } },
  { name: "Tinutuan Gedi Campur Mie", unitPrice: 15000, quantities: {} },
  { name: "Mie Cakalang", unitPrice: 15000, quantities: {} },
  { name: "Tinutuan + CUP", unitPrice: 20000, quantities: {} },
  { name: "milu goreng", unitPrice: 3000, quantities: { Ai: 1, Patris: 1, Bende: 1, Echa: 1 } },
  { name: "nike goreng", unitPrice: 3000, quantities: { Ai: 1, Patris: 2, Bende: 1, Echa: 1 } },
  { name: "tahu rebus", unitPrice: 2500, quantities: { Ai: 1, Calvien: 2, Bende: 1 } },
  { name: "Tahu goreng", unitPrice: 2500, quantities: {} },
  { name: "tahu tore", unitPrice: 2500, quantities: { Ai: 1, Calvien: 1, Patris: 1, Echa: 1 } },
  { name: "pisang goreng", unitPrice: 2500, quantities: {} },
];

export const MARLAN_FINAL_PRICE = 91700;
export const MARLAN_PARKING = 3000;
