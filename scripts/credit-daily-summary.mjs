#!/usr/bin/env node
/**
 * credit-daily-summary.mjs — PÄEVANE kulu-kokkuvõte + krediit-staatus → Telegram (Tarmo 2026-12-14).
 *
 * MIKS (task 3 fallback): Anthropic API EI anna ettemakstud krediidi $-jääki (pole balance-endpointi;
 *   Admin cost_report annab KULU, mitte JÄÄKi). Seega "$-jääk < $50" lävi pole võimalik → Tarmo fallback:
 *   (a) hoiatus esimesel "credit balance too low" veal (alertCreditLow, credit-probe + mid-run), JA
 *   (b) SEE päevane kokkuvõte — kulu-trend + krediit-probe staatus (OK/maas) proxyna jäägile.
 *
 * Kutsub: currentSpend() (lokaalne kuu-liider) + probeCredit() (1-token proov: OK/maas/api).
 *   today-delta = kuu-kogusumma − eilne snapshot (snap-fail /opt/eumotors-tasks/reports/credit-daily-snap.json).
 *   Kuu-vahetus / esimene jooks → today = kogu kuu-summa (ohutu, mitte negatiivne).
 *
 * EI ole gate — alati exit 0 (raport, mitte värav). Telegram puudu → vaikne no-op (notify-telegram).
 * Kasutus: set -a; . /opt/eumotors-tasks/.env; set +a; node scripts/credit-daily-summary.mjs
 */
import fs from "node:fs";
import { currentSpend, sendTelegram } from "./lib/spend-guard.mjs";
import { probeCredit } from "./lib/credit-guard.mjs";

const SNAP = process.env.XLM_CREDIT_SNAP || "/opt/eumotors-tasks/reports/credit-daily-snap.json";
const KEY = process.env.ANTHROPIC_API_KEY;

const s = currentSpend();
const monthTotal = s.total_usd || 0;
const limit = s.limit_usd || 0;

let snap = {};
try { snap = JSON.parse(fs.readFileSync(SNAP, "utf8")); } catch { snap = {}; }
const sameMonth = snap.month === s.month;
const todayDelta = sameMonth ? Math.max(0, monthTotal - (snap.month_total || 0)) : monthTotal;

// krediit-probe (odav 1-token). api-maas ≠ krediit-maas (ära aja segamini).
let creditLine = "krediit: (probe vahele — ANTHROPIC_API_KEY puudub)";
let creditDown = false;
if (KEY) {
  const p = await probeCredit({ apiKey: KEY });
  if (p.status === "ok") creditLine = "krediit: ✅ OK";
  else if (p.status === "credit") { creditLine = "krediit: 🔴 MAAS (balance too low)"; creditDown = true; }
  else if (p.status === "usage") creditLine = "krediit: ⚠️ workspace spend-cap täis";
  else creditLine = `krediit: ℹ️ probe ebaõnnestus (${p.detail})`;
}

// top-3 taski kuu-kulu (kontekst — by_task on kumulatiivne kuu, mitte päev)
const topTasks = Object.entries(s.by_task || {})
  .sort((a, b) => (b[1].usd || 0) - (a[1].usd || 0)).slice(0, 3)
  .map(([t, v]) => `${t} $${(v.usd || 0).toFixed(2)}`).join(" · ") || "(by_task tühi)";

const pct = limit > 0 ? ((monthTotal / limit) * 100).toFixed(0) : "?";
const dateStr = new Date().toISOString().slice(0, 10);
const msg = `📊 XLM päevane kulu ${dateStr}
Täna: ~$${todayDelta.toFixed(2)} · Kuu: $${monthTotal.toFixed(2)} / $${limit} (${pct}%)
${creditLine}
Kuu top: ${topTasks}
NB: "täna" = lokaalne XL-kulu-delta (konservatiivne põrand); ettemakstud krediidi $-jääki API ei anna.${creditDown ? "\n⚠️ Krediit maas — LLM-sammud degrade'vad (laoseis/hind JÄTKUB). Lisa krediit / kontrolli auto-reload." : ""}`;

const sent = sendTelegram(msg);
console.log(msg);
console.log(sent ? "\n(Telegram saadetud)" : "\n(Telegram no-op — token puudub)");

// uuenda snapshot JÄRGMISE päeva delta jaoks
try { fs.writeFileSync(SNAP, JSON.stringify({ date: dateStr, month: s.month, month_total: monthTotal })); }
catch (e) { console.error(`snapshot kirjutus ebaõnnestus: ${String((e && e.message) || e).slice(0, 80)}`); }

process.exit(0);
