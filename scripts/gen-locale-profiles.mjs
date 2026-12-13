#!/usr/bin/env node
/**
 * gen-locale-profiles.mjs — LOCALE-PROFIIL SSoT → committed koopiad (HARD RULE #14 Faas 0).
 *
 * SSoT: config/locales/{et,en,es}.json (repo-root). Host-skriptid (metric-et backfill/hook)
 * loevad SSoT-i OTSE. Konteinerid (storefront/backend) EI näe repo-rooti build-ajal
 * (docker-compose build context = ./storefront resp. ./backend) → vajavad committed koopiat.
 *
 * Muster = sama kui slug-redirects.generated.json / morph-et-query.generated.json:
 * genereeri → commiti → konteiner-build bundleb. Uue keele lisamine = uus config/locales/<xx>.json
 * + rerun (0 koodimuudatust mujal).
 *
 * Kasutus:
 *   node scripts/gen-locale-profiles.mjs          # genereeri + kirjuta koopiad
 *   node scripts/gen-locale-profiles.mjs --check  # CI: FAIL (exit 1) kui koopia erineb SSoT-st (drift)
 */
import { readFileSync, writeFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SRC_DIR = join(ROOT, "config", "locales");
// storefront = .json (Next.js bundler inline'ib JSON-importi). backend = .ts: medusa build on
// tsc per-fail (EI bundle .json) → .json-import = runtime require(".json") MODULE_NOT_FOUND
// (0 .json /app/src-s). .ts kompileerub .js-ks → ALATI runtime'is olemas.
const JSON_TARGET = join(ROOT, "storefront", "lib", "locale", "locales.generated.json");
const TS_TARGET = join(ROOT, "backend", "src", "lib", "locales.generated.ts");
const CHECK = process.argv.includes("--check");

// Loe kõik SSoT-profiilid → üks objekt { et:{...}, en:{...}, es:{...} }
const combined = {};
for (const f of readdirSync(SRC_DIR).filter((n) => n.endsWith(".json")).sort()) {
  const locale = f.replace(/\.json$/, "");
  combined[locale] = JSON.parse(readFileSync(join(SRC_DIR, f), "utf8"));
}
const banner = { _generated: "scripts/gen-locale-profiles.mjs — SSoT=config/locales/*.json — ÄRA MUUDA KÄSITSI" };
const obj = { ...banner, ...combined };
const jsonPayload = JSON.stringify(obj, null, 2) + "\n";
const tsPayload =
  `// ${banner._generated}\n` +
  `// Backend-koopia (.ts, mitte .json): medusa build = tsc per-fail, EI bundle .json → .ts\n` +
  `// kompileerub .js-ks ja on alati runtime'is. Loe: backend/src/lib/locale-profile.ts.\n` +
  `/* eslint-disable */\n` +
  `const LOCALES = ${JSON.stringify(obj, null, 2)} as const;\n` +
  `export default LOCALES;\n`;

const TARGETS = [[JSON_TARGET, jsonPayload], [TS_TARGET, tsPayload]];
let drift = false;
for (const [t, payload] of TARGETS) {
  let cur = null;
  try { cur = readFileSync(t, "utf8"); } catch { /* puudub */ }
  if (CHECK) {
    if (cur !== payload) { console.error(`DRIFT: ${t} erineb SSoT-st (jooksuta node scripts/gen-locale-profiles.mjs)`); drift = true; }
  } else {
    if (cur !== payload) { writeFileSync(t, payload); console.log(`kirjutatud: ${t}`); }
    else console.log(`muutumatu: ${t}`);
  }
}
if (CHECK && drift) process.exit(1);
if (CHECK) console.log(`OK — koopiad sünkroonis SSoT-ga (${Object.keys(combined).join(", ")})`);
