#!/usr/bin/env node
/**
 * source-corpus-ssot.test.mjs — JÕUSTAB: KÕIK audit/validaator-skriptid kasutavad SAMA
 * sourceCorpus() SSoT-d (scripts/lib/en-master-clean.mjs). (Tarmo 2026-12-17 item 5.)
 *
 * MIKS: 28/30 "fabrikatsiooni" mõõtmisviga tekkis, kui üks validaator ehitas allika-korpuse ISE
 * ILMA selling_points + specs'ita → vale-positiivsed. Kui iga validaator ehitab oma allika, triivivad
 * nad vaikselt (tõestus: en-master-dry-sample.mjs sourceCorpus oli JUBA kaotanud dimsLines-adjaentsuse).
 * See test KUKUB, kui mõni skript ehitab allika ise — nii see viga EI KORDU.
 *
 * Jooksuta:  cd /opt/xlmarket-github && node scripts/lib/source-corpus-ssot.test.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SCRIPTS = path.resolve(__dirname, "..");          // /opt/xlmarket-github/scripts
const SSOT = "lib/en-master-clean.mjs";                 // ainus koht, kus allika-korpus EHITATAKSE

let fails = 0;
const ok = (b, msg) => { console.log(`${b ? "✓" : "✗"} ${msg}`); if (!b) fails++; };

// ── kõik .mjs skriptid (scripts/ + scripts/lib/), v.a node_modules ──
function listMjs(dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === "node_modules") continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...listMjs(full));
    else if (e.name.endsWith(".mjs")) out.push(full);
  }
  return out;
}
const allMjs = listMjs(SCRIPTS);

// ── REEGEL A (anti-shadow): allika-korpuse ehitajad (sourceCorpus/specsLines/dimsLines)
//    EI tohi olla defineeritud mujal kui SSoT-s. Vari-koopia = triivi-oht = 28/30 klass. ──
const SHADOW_RE = /^\s*(?:export\s+)?(?:function\s+(sourceCorpus|specsLines|dimsLines)\b|const\s+(sourceCorpus|specsLines|dimsLines)\s*=)/m;
console.log("── REEGEL A: 0 vari-definitsiooni (sourceCorpus/specsLines/dimsLines) väljaspool SSoT ──");
for (const f of allMjs) {
  const rel = path.relative(SCRIPTS, f);
  if (rel === SSOT) continue; // SSoT ISE tohib (ainsana) neid defineerida
  const src = fs.readFileSync(f, "utf8");
  const m = src.match(SHADOW_RE);
  ok(!m, `${rel}: ei defineeri oma allika-ehitajat${m ? ` → LEITUD «${(m[1] || m[2])}» (import SSoT-st!)` : ""}`);
}

// ── REEGEL B (wiring): iga LLM-täpsus/fabrikatsiooni-validaator PEAB importima sourceCorpus
//    SSoT-st (mitte oma title+description kokkupanek). ──
// Loend: skriptid, mis annavad allika-korpuse LLM-kohtunikule faktikontrolliks/täpsuseks.
const VALIDATORS = [
  "en-master-backfill.mjs",   // GEN + 6 väravat (backfill + öine hook)
  "en-master-detect.mjs",     // meetriline/ühiku-detekt
  "en-master-remetric.mjs",   // re-metric audit
  "en-master-review.mjs",     // GEN-kvaliteedi re-judge
  "en-master-rangefix.mjs",   // vahemiku-sidusus
  "audit-recon-regen.mjs",    // reconcile-audit (Opus)
];
const IMPORT_SSOT_RE = /import\s*\{[^}]*\bsourceCorpus\b[^}]*\}\s*from\s*["'][^"']*en-master-clean\.mjs["']/s;
console.log("\n── REEGEL B: iga validaator impordib sourceCorpus SSoT-st ──");
for (const name of VALIDATORS) {
  const f = path.join(SCRIPTS, name);
  if (!fs.existsSync(f)) { ok(false, `${name}: FAIL puudub (loend aegunud?)`); continue; }
  const src = fs.readFileSync(f, "utf8");
  ok(IMPORT_SSOT_RE.test(src), `${name}: impordib { sourceCorpus } en-master-clean.mjs-st`);
}

console.log(`\n${fails === 0 ? "✅ KÕIK validaatorid kasutavad sama sourceCorpus() SSoT-d" : `❌ ${fails} rikkumist — allikat ehitatakse ise (28/30 klass)`}`);
process.exit(fails === 0 ? 0 : 1);
