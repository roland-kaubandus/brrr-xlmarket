// Test: reconcileSpecDims — 5+ näidet (Tarmo direktiiv).
import { reconcileSpecDims } from "./spec-dim-reconcile.mjs";

let fails = 0;
function check(name, cond, detail) {
  if (cond) { console.log(`  ✓ ${name}`); }
  else { fails++; console.log(`  ✗ ${name}${detail ? " — " + detail : ""}`); }
}

// 1. KÜMNEND mm→cm (baking-dish muster): .v matchib dims, .d ühik vale → paranda
{
  const r = reconcileSpecDims(
    { sügavus: { v: 7.9, d: "7.9 mm" }, kaal: { v: 2.35, d: "2.35 kg" } },
    { high: 7.9, long: 33.5, wide: 24.2, unit: "cm" }
  );
  check("1 kümnend mm→cm fix", r.changed && r.fixes.length === 1 && r.specs.sügavus.d === "7.9 cm", JSON.stringify(r.fixes));
  check("1 kaal (ei ole pikkus) puutumata", r.specs.kaal.d === "2.35 kg");
  check("1 why=decimal", r.fixes[0] && r.fixes[0].why === "decimal");
}

// 2. VÕTME-ÜHIK täisarv (korgus_mm) → tõestatav nimest, paranda
{
  const r = reconcileSpecDims(
    { korgus_mm: { v: 30, d: "30 mm" } },
    { high: 30, unit: "cm" }
  );
  check("2 key-unit täisarv fix", r.changed && r.specs.korgus_mm.d === "30 cm", JSON.stringify(r.fixes));
  check("2 why=key-unit", r.fixes[0] && r.fixes[0].why === "key-unit");
}

// 3. MITU VÄLJA samas suunas (täisarvud) → süsteemne, paranda kõik
{
  const r = reconcileSpecDims(
    { mootmed_laius: { v: 26, d: "26 mm" }, mootmed_korgus: { v: 152, d: "152 mm" }, mootmed_sygavus: { v: 36, d: "36 mm" } },
    { wide: 26, high: 152, long: 36, unit: "cm" }
  );
  check("3 multi-field kõik 3 fix", r.changed && r.fixes.length === 3 &&
    r.specs.mootmed_laius.d === "26 cm" && r.specs.mootmed_korgus.d === "152 cm" && r.specs.mootmed_sygavus.d === "36 cm",
    JSON.stringify(r.fixes));
  check("3 why=multi-field", r.fixes.every((f) => f.why === "multi-field"));
}

// 4. WEAK — üksik täisarv, eri skaala (7 m vs dims.high=7cm) → PUUTUMATA + signaal
{
  const r = reconcileSpecDims(
    { kogu_pikkus: { v: 7, d: "7 m" } },
    { high: 7, long: 105, wide: 16, unit: "cm" }
  );
  check("4 weak üksik-täisarv puutumata", !r.changed && r.specs.kogu_pikkus.d === "7 m");
  check("4 weak signaal 1", r.weak.length === 1 && r.weak[0].reason === "single-integer");
}

// 5. RANGE — "94 - 199 mm", madal ots matchib dims.long=94 → PUUTUMATA (range) + signaal
{
  const r = reconcileSpecDims(
    { laius_vahemik: { v: 94, d: "94 - 199 mm" } },
    { long: 94, high: 82.5, wide: 64, unit: "cm" }
  );
  check("5 range puutumata", !r.changed && r.specs.laius_vahemik.d === "94 - 199 mm");
  check("5 range signaal", r.weak.length === 1 && r.weak[0].reason === "range");
}

// 5b. LIIT-MÕÕDE "39,9 × 119,9 × 78,7 mm" (L×W×H, üks lõpp-ühik) — EI OLE vahemik; teljed matchivad dims → paranda
{
  const r = reconcileSpecDims(
    { kogumahu_mm: { v: 119.9, d: "39,9 × 119,9 × 78,7 mm" } },
    { high: 78.7, long: 39.9, wide: 119.9, unit: "cm" }
  );
  check("5b liit-mõõde mm→cm fix", r.changed && r.specs.kogumahu_mm.d === "39,9 × 119,9 × 78,7 cm", JSON.stringify(r.fixes));
  check("5b ei liigitatud range'iks", r.weak.length === 0);
}

// 5c. LIIT-MÕÕDE täisarv + võtme-ühik "35 x 35 mm" (alus_mootmed_mm, dims cm) → paranda key-unit
{
  const r = reconcileSpecDims(
    { alus_mootmed_mm: { v: 35, d: "35 x 35 mm" } },
    { high: 35, long: 92, wide: 35, unit: "cm" }
  );
  check("5c liit-mõõde täisarv key-unit fix", r.changed && r.specs.alus_mootmed_mm.d === "35 x 35 cm", JSON.stringify(r.fixes));
  check("5c why=key-unit", r.fixes[0] && r.fixes[0].why === "key-unit");
}

// 6. VASTUOLUTA — pikkus-ühik juba õige / mitte-pikkus → muutmata, fixes tühi
{
  const r = reconcileSpecDims(
    { laius: { v: 24.2, d: "24.2 cm" }, maht: { v: 3.5, d: "3.5 L" } },
    { wide: 24.2, unit: "cm" }
  );
  check("6 vastuoluta muutmata", !r.changed && r.fixes.length === 0 && r.weak.length === 0);
}

// 7. dims puudub/null → turvaliselt muutmata
{
  const r = reconcileSpecDims({ sügavus: { v: 7.9, d: "7.9 mm" } }, null);
  check("7 dims null → muutmata", !r.changed && r.fixes.length === 0);
}

console.log(fails === 0 ? "\n✅ KÕIK LÄBIS (spec-dim-reconcile)" : `\n❌ ${fails} FAIL`);
process.exit(fails === 0 ? 0 : 1);
