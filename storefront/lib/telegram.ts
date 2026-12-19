import "server-only"

// Telegram helper (storefront) — SAMA env-nimed mis backend/src/lib/telegram.ts +
// scripts/lib/notify-telegram.sh (TELEGRAM_BOT_TOKEN + TELEGRAM_CHAT_ID) → üks SSoT-saladus.
// Env puudub → GRACEFUL DEGRADE: console.error (nähtav logis), EI viska (ei katkesta voogu).
// HARD RULE #11: saladust (tokenit) EI logita.
export async function notifyTelegram(text: string): Promise<void> {
  const token = process.env.TELEGRAM_BOT_TOKEN
  const chatId = process.env.TELEGRAM_CHAT_ID
  if (!token || !chatId) {
    console.error(`[TELEGRAM] BOT_TOKEN/CHAT_ID puudub — hoiatus jääb SAATMATA: ${text}`)
    return
  }
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, text, disable_web_page_preview: true }),
    })
    if (!res.ok) console.error(`[TELEGRAM] saatmine ebaõnnestus (HTTP ${res.status}) — orig: ${text}`)
  } catch (e) {
    console.error(`[TELEGRAM] saatmine kukkus: ${(e as Error)?.message || e} — orig: ${text}`)
  }
}
