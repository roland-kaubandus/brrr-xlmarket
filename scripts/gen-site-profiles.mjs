#!/usr/bin/env node
/**
 * gen-site-profiles.mjs — SITE/RIIK-PROFIIL SSoT → committed koopiad (HARD RULE #14).
 *
 * SSoT: config/sites/{ee,es-test,...}.json (repo-root). Konteinerid (storefront/backend)
 * EI näe repo-rooti build-ajal (docker-compose build context = ./storefront resp. ./backend)
 * → vajavad committed koopiat. Sama muster kui gen-locale-profiles.mjs.
 *
 * SITE-profiil = RIIK-telg (KM riigist, region, ladu, juriidiline isik, valuuta, ajavöönd).
 * KM liigub LOCALE-profiililt SITE-profiilile: KM tuleb RIIGIST, mitte keelest.
 * Uue riigi lisamine = uus config/sites/<id>.json + rerun (0 koodimuudatust mujal).
 *
 * Kasutus:
 *   node scripts/gen-site-profiles.mjs          # genereeri + kirjuta koopiad
 *   node scripts/gen-site-profiles.mjs --check  # CI: FAIL (exit 1) kui koopia erineb SSoT-st (drift)
 */
import { readFileSync, writeFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SRC_DIR = join(ROOT, "config", "sites");
// storefront = .json (Next.js bundler inline'ib JSON-importi). backend = .ts: medusa build on
// tsc per-fail (EI bundle .json) → .json-import = runtime require(".json") MODULE_NOT_FOUND.
// .ts kompileerub .js-ks → ALATI runtime'is olemas.
const JSON_TARGET = join(ROOT, "storefront", "lib", "site", "sites.generated.json");
const TS_TARGET = join(ROOT, "backend", "src", "lib", "sites.generated.ts");
const CHECK = process.argv.includes("--check");

// Loe kõik SSoT-profiilid → üks objekt { ee:{...}, "es-test":{...} }. Võti = faili id (nime järgi).
const combined = {};
for (const f of readdirSync(SRC_DIR).filter((n) => n.endsWith(".json")).sort()) {
  const id = f.replace(/\.json$/, "");
  combined[id] = JSON.parse(readFileSync(join(SRC_DIR, f), "utf8"));
}
const banner = { _generated: "scripts/gen-site-profiles.mjs — SSoT=config/sites/*.json — ÄRA MUUDA KÄSITSI" };
const obj = { ...banner, ...combined };
const jsonPayload = JSON.stringify(obj, null, 2) + "\n";
const tsPayload =
  `// ${banner._generated}\n` +
  `// Backend-koopia (.ts, mitte .json): medusa build = tsc per-fail, EI bundle .json → .ts\n` +
  `// kompileerub .js-ks ja on alati runtime'is. Loe: backend/src/lib/site-profile.ts.\n` +
  `/* eslint-disable */\n` +
  `const SITES = ${JSON.stringify(obj, null, 2)} as const;\n` +
  `export default SITES;\n`;

const TARGETS = [[JSON_TARGET, jsonPayload], [TS_TARGET, tsPayload]];
let drift = false;
for (const [t, payload] of TARGETS) {
  let cur = null;
  try { cur = readFileSync(t, "utf8"); } catch { /* puudub */ }
  if (CHECK) {
    if (cur !== payload) { console.error(`DRIFT: ${t} erineb SSoT-st (jooksuta node scripts/gen-site-profiles.mjs)`); drift = true; }
  } else {
    if (cur !== payload) { writeFileSync(t, payload); console.log(`kirjutatud: ${t}`); }
    else console.log(`muutumatu: ${t}`);
  }
}
if (CHECK && drift) process.exit(1);
if (CHECK) console.log(`OK — koopiad sünkroonis SSoT-ga (${Object.keys(combined).join(", ")})`);
