#!/usr/bin/env node
/**
 * metric-et.test.mjs — localizeEt regressioontestid.
 *
 * Fookus: TUHANDETE-ERALDAJA reegel (Tarmo 2026-12-15 ②, HARD RULE #14) + IDEMPOTENTSUS.
 *   Tuhanded → profiili thousands (ET " ") AINULT kui ÜHESELT tuhanded:
 *     (a) ≥2 koma-gruppi, (b) järgneb punkt-kümnend, (c) järgneb imperiaal-ühik,
 *     (d) tekst on EN-konventsioonis (depth-0 punkt-kümnend olemas = värske tõlge).
 *   Üksik koma-grupp + meetriline ühik ILMA EN-kontekstita → FAIL-CLOSED (võib olla kümnend) → PUUTUMATA.
 *   KORRUPTSIOONI-VASTANE: lokaliseeritud kümnend "9,525 mm" (3/8") EI tohi muutuda "9 525 mm"-ks.
 *
 * Käivita: node scripts/lib/metric-et.test.mjs   (exit 0 = pass, 1 = fail)
 */
import { localizeEt } from "./metric-et.mjs";

let fail = 0;
function eq(got, want, name) {
  const ok = got === want;
  if (!ok) { fail++; console.error(`❌ ${name}\n   ootus: ${JSON.stringify(want)}\n   saadud: ${JSON.stringify(got)}`); }
  else console.log(`✅ ${name}`);
}

// ── (a) ≥2 koma-gruppi = üheselt tuhanded (ka lokaliseeritud tekstis) ──
eq(localizeEt("1,234,567"), "1 234 567", "a: topelt-grupp 1,234,567 → 1 234 567");

// ── (b) järgneb punkt-kümnend = koma on tuhanded ──
eq(localizeEt("3,787.5 kg"), "3 787,5 kg", "b: 3,787.5 kg → 3 787,5 kg");
eq(localizeEt("13,200.5 kg"), "13 200,5 kg", "b: 13,200.5 kg → 13 200,5 kg");

// ── (c) järgneb imperiaal-ühik = tuhanded (meetrilise kümnendi järel on meetriline ühik) ──
eq(localizeEt("13,200 LBS"), "13 200 lbs", "c: imperiaal 13,200 LBS → 13 200 lbs (+ühik-korrastus)");
eq(localizeEt("Dolly 13,200 LBS/6T"), "Dolly 13 200 lbs/6T", "c: 13,200 LBS/6T → 13 200 (tuhanded + UNIT_FIX lbs)");

// ── (d) EN-konventsioon (depth-0 punkt-kümnend olemas) → üksik koma-grupp = tuhanded ──
eq(localizeEt("32 mm x 9.6 m, 23,723 kg"), "32 mm x 9,6 m, 23 723 kg", "d: EN-konv → 23,723 kg → 23 723 kg; 9.6→9,6");
eq(localizeEt("2,439 x 3,048 mm; 2.5 thick"), "2 439 x 3 048 mm; 2,5 thick", "d: EN-konv (2.5) → mm-tuhanded teisendatud");

// ── KÜMNEND (sh toll) → koma, tuhanded-pass EI puutu ──
eq(localizeEt('0.035"'), '0,035"', "juhtiv-null kümnend: 0.035\" → 0,035\" (EI tuhanded)");
eq(localizeEt('4.3" screen'), '4,3" screen', "toll-kümnend: 4.3\" → 4,3\" (ÕIGE, Tarmo ②)");
eq(localizeEt('8x6.5"'), '8x6,5"', "mõõt-paar toll-kümnend: 8x6.5\" → 8x6,5\"");
eq(localizeEt("3.5 cm"), "3,5 cm", "lihtne kümnend: 3.5 cm → 3,5 cm");

// ── FAIL-CLOSED: üksik koma-grupp + meetriline ühik ILMA EN-kontekstita → PUUTUMATA (kahtlus) ──
eq(localizeEt("9,525 mm"), "9,525 mm", "KORRUPTSIOONI-VASTANE: lokaliseeritud 9,525 mm (3/8\") → PUUTUMATA");
eq(localizeEt("4,572 m"), "4,572 m", "KORRUPTSIOONI-VASTANE: lokaliseeritud 4,572 m (15 ft) → PUUTUMATA");
eq(localizeEt("23,723 kg"), "23,723 kg", "fail-closed: üksik 23,723 kg ilma EN-konv → PUUTUMATA");
eq(localizeEt("Max load 2,500 kg capacity"), "Max load 2,500 kg capacity", "fail-closed: 2,500 kg ilma EN-konv → PUUTUMATA");

// ── FAIL-CLOSED: ebavalid tuhande-grupp ──
eq(localizeEt("1,2345"), "1,2345", "ebavalid grupp (4 numbrit): 1,2345 → puutumata");
eq(localizeEt("12,34"), "12,34", "ebavalid grupp (2 numbrit): 12,34 → puutumata");

// ── SULU-SISU = verbatim allikas → tuhanded-pass EI puutu ──
eq(localizeEt("(13,200 lbs)"), "(13,200 lbs)", "sulus tuhanded: (13,200 lbs) → puutumata");
eq(localizeEt("5 cm (2.5\")"), "5 cm (2.5\")", "sulus kümnend: (2.5\") → puutumata (allikas)");
eq(localizeEt("33,5 cm (13.2\")"), "33,5 cm (13.2\")", "meetriline koma ees, sulus allikas punkt: puutumata");

// ── IDEMPOTENTSUS: teine jooks = no-op (lokaliseeritud sisend ei korru) ──
const once = localizeEt("32 mm x 9.6 m, 23,723 kg");
eq(localizeEt(once), once, "IDEMPOTENTNE: localizeEt(localizeEt(x)) === localizeEt(x)");

if (fail) { console.error(`\n❌ ${fail} testi KUKKUS`); process.exit(1); }
console.log("\n✅ KÕIK LÄBIS");
