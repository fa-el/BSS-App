import { formatRupiah } from "@bss/core";
import { ApiError } from "../errors";
import { getResults, getTransactionDetail } from "./transactions";

const config = () => ({
  token: process.env.TELEGRAM_BOT_TOKEN ?? "",
  chatId: process.env.TELEGRAM_CHAT_ID ?? "",
  apiUrl: process.env.TELEGRAM_API_URL ?? "https://api.telegram.org",
});

export const telegramStatus = () => {
  const { token, chatId } = config();
  return { configured: Boolean(token && chatId) };
};

const MAX_PHOTO_BYTES = 10 * 1024 * 1024; // Telegram sendPhoto limit

function formatDateId(date: string) {
  return new Date(`${date}T00:00:00`).toLocaleDateString("id-ID", { day: "numeric", month: "long", year: "numeric" });
}

/** Caption: transaction title, payment destination, and the per-person amounts as text fallback. */
export async function buildCaption(id: number) {
  const [detail, result] = await Promise.all([getTransactionDetail(id), getResults(id)]);
  const title = [detail.name, detail.application?.name].filter(Boolean).join(" · ");
  const lines = [`🧾 ${title}`, `📅 ${formatDateId(detail.transactionDate)}${detail.status === "DRAFT" ? " (draft)" : ""}`, ""];
  if (detail.paymentTo || detail.paymentAccount) {
    lines.push("💳 Pembayaran ke:");
    if (detail.paymentTo) lines.push(detail.paymentTo);
    if (detail.paymentAccount) lines.push(detail.paymentAccount);
    lines.push("");
  }
  const payers = result.participants.filter((p) => p.finalAmount !== 0);
  for (const p of payers) lines.push(`• ${p.name}: ${formatRupiah(p.finalAmount)}`);
  lines.push(`Total: ${formatRupiah(result.totalFinalAmount)}`);
  // Telegram caption limit is 1024 characters
  const caption = lines.join("\n");
  return caption.length > 1024 ? `${caption.slice(0, 1020)}…` : caption;
}

export async function sendResultToTelegram(id: number, photo: File) {
  const { token, chatId, apiUrl } = config();
  if (!token || !chatId) {
    throw new ApiError(503, "TELEGRAM_NOT_CONFIGURED", "Telegram belum dikonfigurasi. Isi TELEGRAM_BOT_TOKEN dan TELEGRAM_CHAT_ID di apps/api/.env");
  }
  if (!photo.type.startsWith("image/")) throw new ApiError(400, "INVALID_PHOTO", "File harus berupa gambar");
  if (photo.size > MAX_PHOTO_BYTES) throw new ApiError(400, "PHOTO_TOO_LARGE", "Gambar maksimal 10 MB");

  const caption = await buildCaption(id);
  const form = new FormData();
  form.set("chat_id", chatId);
  form.set("caption", caption);
  form.set("photo", photo, photo.name || "ringkasan.png");

  let res: Response;
  try {
    res = await fetch(`${apiUrl}/bot${token}/sendPhoto`, { method: "POST", body: form });
  } catch {
    throw new ApiError(502, "TELEGRAM_UNREACHABLE", "Tidak dapat terhubung ke Telegram");
  }
  const body = (await res.json().catch(() => null)) as { ok?: boolean; description?: string } | null;
  if (!res.ok || !body?.ok) {
    const description = body?.description ?? `HTTP ${res.status}`;
    const hint = /chat not found/i.test(description)
      ? " — periksa TELEGRAM_CHAT_ID: chat pribadi berupa angka positif (tanpa tanda minus) dan pengguna harus sudah menekan Start pada bot; grup diawali -100 dan bot harus menjadi anggota."
      : "";
    throw new ApiError(502, "TELEGRAM_ERROR", `Telegram menolak pesan: ${description}${hint}`);
  }
  return { sent: true, caption };
}
