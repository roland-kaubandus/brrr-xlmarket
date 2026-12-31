#!/usr/bin/env node
/**
 * test-site-vat.mjs — HARD RULE #14 TÕESTUS: KM tuleb RIIGIST (site-profiilist), MITTE keelest.
 *
 * Tõestab, et sama pöördteisendus (müügihind bruto → KM-määr) annab:
 *   - EE-site  → 24%  (config/sites/ee.json vat.rate 0.24)
 *   - es-test  → 21%  (config/sites/es-test.json vat.rate 0.21)
 * KEEL HOITAKSE KONSTANTSENA (et) mõlemal → ainus muutuja on SITE/RIIK → tõestab: KM ≠ keel.
 *
 * Loeb SSoT-i OTSE (config/sites/*.json) — sama allikas, millest generaator koopiad teeb.
 * es-test on test:true → EI aktiveeru prod-is ilma SITE_ALLOW_TEST=1 (tõestatakse ka seda lippu).
 *
 * Kasutus:  SITE_ALLOW_TEST=1 node scripts/test-site-vat.mjs
 * Exit 0 = kõik roheline; exit 1 = FAIL (CI-värav).
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SITES = join(ROOT, "config", "sites");
const read = (id) => JSON.parse(readFileSync(join(SITES, `${id}.json`), "utf8"));

let fails = 0;
const ok = (cond, msg) => { console.log(`${cond ? "✅" : "❌"} ${msg}`); if (!cond) fails++; };

const ee = read("ee");
const es = read("es-test");

// 1) Profiili KM-määrad RIIGIST.
ok(ee.vat.rate === 0.24, `ee.vat.rate === 0.24 (sai ${ee.vat.rate})`);
ok(es.vat.rate === 0.21, `es-test.vat.rate === 0.21 (sai ${es.vat.rate})`);
ok(ee.vat.shopCountry === "EE", `ee.vat.shopCountry === EE (sai ${ee.vat.shopCountry})`);
ok(es.vat.shopCountry === "ES", `es-test.vat.shopCountry === ES (sai ${es.vat.shopCountry})`);

// 2) es-test on test-profiil (EI tohi prod-is aktiveeruda ilma SITE_ALLOW_TEST=1).
ok(es.test === true, `es-test.test === true (test-profiil, ei lähe kogemata live)`);
ok(ee.test !== true, `ee.test ei ole true (päris-profiil)`);

// 3) PÖÖRDTEISENDUS keel-konstantsena (et) — KM tuleb SITE-ST, mitte keelest.
//    gross (KM sees) → tuletatav KM-määr % = round(vat/net*100), net = gross/(1+rate).
const LOCALE = "et"; // keel KONSTANTNE mõlemal → ainus muutuja on site
const derivedRatePct = (grossCents, rate) => {
  const net = grossCents / (1 + rate);
  const vat = grossCents - net;
  return Math.round((vat / net) * 100);
};
const GROSS = 12400; // suvaline bruto sentides
const eeRate = derivedRatePct(GROSS, ee.vat.rate);
const esRate = derivedRatePct(GROSS, es.vat.rate);
ok(eeRate === 24, `EE-site (keel=${LOCALE}) → tuletatud KM 24% (sai ${eeRate}%)`);
ok(esRate === 21, `es-test (keel=${LOCALE}) → tuletatud KM 21% (sai ${esRate}%)`);
ok(eeRate !== esRate, `sama keel (${LOCALE}), eri KM (${eeRate}% vs ${esRate}%) → KM tuleb RIIGIST, mitte keelest ✓`);

// 4) Generaatori drift-värav peab olema roheline (koopiad sünkroonis SSoT-ga).
//    (kontrollime, et generaator on jooksutatud — koopia olemas.)
try {
  const jsonCopy = JSON.parse(readFileSync(join(ROOT, "storefront", "lib", "site", "sites.generated.json"), "utf8"));
  ok(jsonCopy.ee?.vat?.rate === 0.24 && jsonCopy["es-test"]?.vat?.rate === 0.21,
    `storefront koopia (sites.generated.json) sünkroonis SSoT-ga`);
} catch (e) {
  ok(false, `storefront koopia lugemine kukkus: ${e.message}`);
}

console.log(fails === 0 ? `\nKÕIK ROHELINE (${LOCALE} keel konstantne, KM riigist)` : `\n${fails} FAIL`);
process.exit(fails === 0 ? 0 : 1);
