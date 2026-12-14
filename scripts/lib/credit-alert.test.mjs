// credit-alert.test.mjs — alertCreditLow dedup + state-faili testid (Tarmo 2026-12-14 task 3).
// Jooksuta: node --test scripts/lib/credit-alert.test.mjs
// OHUTUS: EI source'i /opt/eumotors-tasks/.env → TELEGRAM_* tühjad → notify-telegram.sh no-op (EI päris-saatmist).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// Isoleeri liider-kataloog + garanteeri Telegram no-op ENNE dünaamilist importi (LEDGER_DIR loetakse laadimisel).
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), "xlm-credit-"));
process.env.XLM_SPEND_LEDGER_DIR = DIR;
process.env.TELEGRAM_BOT_TOKEN = "";
process.env.TELEGRAM_CHAT_ID = "";

const { alertCreditLow } = await import("./spend-guard.mjs");

test("alertCreditLow: 1×/protsess dedup + creditAlertDate state", () => {
  const first = alertCreditLow("Your credit balance is too low", { ctx: "test" });
  const second = alertCreditLow("Your credit balance is too low", { ctx: "test" });
  assert.equal(first, true, "esimene kutse → saadab (true)");
  assert.equal(second, false, "teine kutse samas protsessis → dedup (false)");

  const mk = new Date().toISOString().slice(0, 7); // YYYY-MM
  const today = new Date().toISOString().slice(0, 10); // YYYY-MM-DD
  const st = JSON.parse(fs.readFileSync(path.join(DIR, `spend-${mk}.state.json`), "utf8"));
  assert.equal(st.creditAlertDate, today, "state salvestab tänase kuupäeva (päev-dedup)");
});

test("alertCreditLow: force=true möödub dedup'ist", () => {
  const forced = alertCreditLow("Your credit balance is too low", { ctx: "test", force: true });
  assert.equal(forced, true, "force → saadab ka peale dedup'i");
});
