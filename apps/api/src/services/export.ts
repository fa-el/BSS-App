import ExcelJS from "exceljs";
import { getResults, getTransactionDetail } from "./transactions";

const RP = '"Rp"#,##0;-"Rp"#,##0';

/** Workbook laid out like worksheet "Marlan": items × participants, then the recap rows. */
export async function exportTransactionXlsx(id: number): Promise<{ filename: string; buffer: Buffer }> {
  const [detail, result] = await Promise.all([getTransactionDetail(id), getResults(id)]);
  const wb = new ExcelJS.Workbook();
  wb.creator = "BSS";
  const ws = wb.addWorksheet(detail.name.slice(0, 31).replace(/[\\/?*[\]:]/g, " ") || "Transaksi");

  const people = result.participants;
  const nCols = 2 + people.length;
  const bold = { bold: true } as const;

  ws.addRow([detail.name]).font = { bold: true, size: 14 };
  ws.addRow([`Kode: ${detail.transactionCode}`, `Tanggal: ${detail.transactionDate}`, detail.application ? `Aplikasi: ${detail.application.name}` : ""]);
  ws.addRow([`Status: ${detail.status}`, `Versi kalkulasi: ${result.calculationVersion}`]);
  ws.addRow([]);

  const header = ws.addRow(["Item", "Harga", ...people.map((p) => p.name), "Total Qty", "Subtotal Item"]);
  header.font = bold;
  header.eachCell((c) => (c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFDCE6F1" } }));

  for (const item of detail.items) {
    const summary = result.items.find((s) => s.itemId === item.id);
    ws.addRow([
      item.itemName,
      item.unitPrice,
      ...people.map((p) => item.quantities[p.participantId] ?? 0),
      summary?.totalQuantity ?? 0,
      summary?.subtotal ?? 0,
    ]);
  }

  const recap = (label: string, values: (number | string)[], total: number | string, fmt?: string) => {
    const row = ws.addRow([label, "", ...values, "", total]);
    row.font = bold;
    if (fmt) {
      for (let c = 3; c <= nCols; c++) row.getCell(c).numFmt = fmt;
      row.getCell(nCols + 2).numFmt = fmt;
    }
    return row;
  };
  recap("Total harga per peserta", people.map((p) => p.subtotal), result.totalItemAmount, RP);
  recap("Persentase", people.map((p) => p.percentage / 100), "", "0.00%");
  recap("Persentase bulat", people.map((p) => p.roundedPercentage / 100), result.totalRoundedPercentage / 100, "0%");
  const promoRow = recap("Alokasi Promo - Parkir", people.map((p) => p.promoAllocation), result.totalPromoAllocation, RP);
  promoRow.getCell(2).value = result.promoParking;
  promoRow.getCell(2).numFmt = RP;
  recap("Total pembayaran", people.map((p) => p.finalAmount), result.totalFinalAmount, RP);

  ws.addRow([]);
  for (const [label, value] of [
    ["Total harga barang", result.totalItemAmount],
    ["Harga final", result.finalPrice],
    ["Parkir", result.parkingAmount],
    ["Promo - Parkir", result.promoParking],
    ["Harga final + parkir", result.expectedFinalAmount],
    ["Jumlah tagihan peserta", result.totalFinalAmount],
    ["Selisih rekonsiliasi", result.reconciliationDifference],
  ] as const) {
    const row = ws.addRow([label, value]);
    row.getCell(2).numFmt = RP;
  }

  for (let r = 6; r < 6 + detail.items.length; r++) {
    ws.getRow(r).getCell(2).numFmt = RP;
    ws.getRow(r).getCell(nCols + 2).numFmt = RP;
  }
  ws.getColumn(1).width = 28;
  ws.getColumn(2).width = 14;
  for (let c = 3; c <= nCols + 2; c++) ws.getColumn(c).width = 12;
  ws.views = [{ state: "frozen", xSplit: 2, ySplit: 5 }];

  const buffer = Buffer.from(await wb.xlsx.writeBuffer());
  return { filename: `${detail.transactionCode}.xlsx`, buffer };
}
