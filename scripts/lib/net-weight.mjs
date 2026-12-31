// scripts/lib/net-weight.mjs
// SSoT: toote NETO-kaalu tuletamine kirjelduse "Net Weight" label'ist (HARD RULE #5 — üks
// transform, kaks kutsujat: (a) spec-extract hook uutele toodetele, (b) kaal-backfill olemas-korpusele).
//
// MIKS: spec-extract LLM sai title+kirjelduse koos → kaal.v sai sageli PEALKIRJA numbri
// (max-koormus / võimsus / haagisekaal). Reegel (Tarmo 2026-12-31): kaal tuleb AINULT kirjelduse
// "Net Weight" väljast — MITTE pealkirjast, MITTE feedi bruto-väljast (weight_kg = pakendiga/saatmine).
//
// BRÄND-AGNOSTILINE (HARD RULE #5 multi-feed): "Net Weight" label on bränd-sõltumatu; kg-väärtus
// eelistatud lb ees (feed annab ise kg — väldib lb→kg ümardusviga). Powermat/BlackTools/KraftDele
// feedid, mis kasutavad sama label-mustrit, läbivad sama parseri.

const LB_TO_KG = 0.453592;

function round2(n) {
  if (!Number.isFinite(n)) return null;
  return Math.round(n * 100) / 100;
}

// Leia kg-arv segmendist: eelista eksplitsiitset "X kg", muidu teisenda "X lb".
// "2.87 lbs / 1.3 kg" → 1.3 ; "40lb/18kg" → 18 ; "10.1 kg / 22.27 lbs" → 10.1 ; "5 kg (Net)" → 5
function extractKg(seg) {
  if (!seg) return null;
  const kgm = seg.match(/(\d+(?:[.,]\d+)?)\s*kg\b/i);
  if (kgm) return round2(parseFloat(kgm[1].replace(",", ".")));
  const lbm = seg.match(/(\d+(?:[.,]\d+)?)\s*(?:lbs?|pounds?)\b/i);
  if (lbm) return round2(parseFloat(lbm[1].replace(",", ".")) * LB_TO_KG);
  return null;
}

// Parsib NETO-kaalu (kg) kirjeldusest. Tagastab { kg, unit:'kg', raw, label } VÕI null.
// AINULT usaldusväärne "Net Weight" label (sh "N.W.", "Nettokaal"). Gross/Product/Item/Max/Capacity
// EI ole net → null (need lähevad kohtuniku-hulka, mitte deterministlikku backfilli).
export function parseNetWeightKg(descRaw) {
  if (!descRaw) return null;
  const text = String(descRaw).replace(/<[^>]+>/g, " ").replace(/&nbsp;/gi, " ").replace(/\s+/g, " ");
  // AINULT eksplitsiitne net-label: "Net Weight", "Nettokaal", "N.W." (PUNKTIDEGA — väldib "FreoN Weight"
  // tüüpi lekke, kus lõtv "n w" muster haaraks vale numbri). Segment kuni koma/semikooloni/| (max 40 t).
  const re = /(?:net\s*weight|nettokaal|\bn\.\s*w\.)\s*[:：]?\s*([^,;|]{0,40})/i;
  const m = text.match(re);
  if (!m) return null;
  const kg = extractKg(m[1]);
  if (kg == null || kg <= 0) return null;
  return { kg, unit: "kg", raw: m[0].trim(), label: "Net Weight" };
}

// Kahtlane spec-kaal — kas vajab parandust? (kasutab backfill kohtuniku-hulga määramiseks)
// kaalV = praegune specs.kaal.v (number või string); titleNums = title numbrid; grossKg = weight_kg
export function isKaalSuspicious(kaalV, titleLeak, grossKg) {
  const v = typeof kaalV === "number" ? kaalV : parseFloat(String(kaalV ?? "").replace(",", "."));
  if (!Number.isFinite(v) || v <= 0) return true;              // 0 / puudub / mitte-arv
  if (titleLeak) return true;                                   // leitud pealkirja-numbri-kokkulangevus
  if (v > 500) return true;                                     // ebarealistlik (ei ole sõiduk)
  if (Number.isFinite(grossKg) && grossKg > 0) {
    const r = v / grossKg;
    if (r > 3 || r < 0.33) return true;                         // suur lahknevus bruto suhtes → tõenäoliselt leke
  }
  return false;
}

// "Räpane" spec-kaal: väärtus ühikuga sees (nt "16.75 lb", "23,21 kg"). Parsib → puhas kg number.
export function cleanDirtyKaalValue(v) {
  if (typeof v === "number") return Number.isFinite(v) && v > 0 ? round2(v) : null;
  const kg = extractKg(String(v ?? ""));
  if (kg != null && kg > 0) return kg;
  const bare = parseFloat(String(v ?? "").replace(",", "."));
  return Number.isFinite(bare) && bare > 0 ? round2(bare) : null;
}

export { round2 as _round2 };
