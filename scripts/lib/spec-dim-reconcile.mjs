// SSoT — spetsi-välja kuva-ühiku (.d) ja Item Dimensions (metadata.dimensions) ÜHITAMINE.
// Juur: spec-extract LLM/mall määrab dimensioonivälja ühiku valesti (nt võtme nimest `korgus_mm`),
//   AGA .v arvväärtus on metric-õige ja langeb kokku autoriteetse metadata.dimensions väärtusega.
//   → .d kuva-ühik tuleb VÄÄRTUSEST/allikast (dims.unit), MITTE võtme nimest.
// Deterministlik, $0 (EI LLM). Üks transform, kolm kutsujat (HARD RULE #5):
//   (a) spec-extract-skus.mjs — juur-fix ekstraktsiooni ajal (uued tooted kohe õiged)
//   (b) spec-dim-reconcile-backfill.mjs — olemasolev korpus (ühekordne)
//   (c) import-pipeline.sh hook — öine turvavõrk delta-SKU-de peal (fail-loud)
//
// OHUTU VAIKIMISI (HARD RULE #6): parandab AINULT tõestatavad juhud; kaheldav → jätab + signaal.

const LEN_UNITS = new Set(["mm", "cm", "dm", "m", "km", "in", "ft"]);

export function lenUnitOf(d) {
  if (typeof d !== "string") return null;
  for (const t of (d.match(/[a-zA-Z]+/g) || [])) {
    const lo = t.toLowerCase();
    if (LEN_UNITS.has(lo)) return lo;
  }
  return null;
}
export function toNum(x) {
  if (typeof x === "number") return Number.isFinite(x) ? x : null;
  if (typeof x === "string") {
    const m = x.replace(",", ".").match(/-?\d+(?:\.\d+)?/);
    return m ? parseFloat(m[0]) : null;
  }
  return null;
}
const eqNum = (a, b) => a != null && b != null && Math.abs(a - b) < 1e-6;
// range/vahemik = ÜHE telje min–max (ebakindel: ei tea, kumb ots matchib → ära puutu).
// NB: `×`/`x` on mõõtme-ERALDAJA (L × W × H, üks lõpp-ühik), MITTE vahemik — see on ohutu
//   (üks ühik kehtib kõigile telgedele; kui teljed matchivad dims, on kogu string valesti sildistatud).
export function isRange(d) {
  if (typeof d !== "string") return false;
  const body = d.replace(/^\s*-/, ""); // juhtiv miinus ei ole range
  return /[-–—]|\.\.|…|\bkuni\b|\bto\b/i.test(body);
}
// võti sisaldab eksplitsiitset pikkus-ühiku märki (korgus_mm, laius_cm) → tõend, et .d ühik tuli nimest
export function keyUnit(key) {
  const m = String(key).toLowerCase().match(/_(mm|cm|dm|m|km)(?:_|$)/);
  return m ? m[1] : null;
}
// asenda esimene terviksõna-ühik .d-s sihtühikuga, säilita arvu-vorming + ülejäänu
export function rewriteUnit(d, from, to) {
  const re = new RegExp(`\\b${from}\\b`, "i");
  return String(d).replace(re, to);
}

/**
 * @param {object} specs  metadata.specs ({ key: {v,d} | "string" })
 * @param {object} dims   metadata.dimensions ({ long,wide,high,unit, ... })
 * @returns {{specs, fixes:[], weak:[], changed:boolean}}
 *   fixes = parandatud väljad (.d ühik → dims.unit); weak = kaheldavad (puutumata, signaal)
 */
export function reconcileSpecDims(specs, dims) {
  const out = { specs, fixes: [], weak: [], changed: false };
  if (!specs || typeof specs !== "object") return out;
  if (!dims || typeof dims !== "object") return out;
  const dimsUnit = typeof dims.unit === "string" ? dims.unit.toLowerCase() : null;
  if (!dimsUnit || !LEN_UNITS.has(dimsUnit)) return out;
  const dimsVals = [];
  for (const [k, v] of Object.entries(dims)) {
    if (k === "unit") continue;
    const n = toNum(v);
    if (n != null) dimsVals.push(n);
  }
  if (!dimsVals.length) return out;

  // kandidaat-vastuolud: .v == mõni dims-väärtus AGA .d pikkus-ühik ≠ dims.unit
  const cands = [];
  for (const [key, val] of Object.entries(specs)) {
    if (!val || typeof val !== "object") continue;
    const v = toNum(val.v);
    const u = lenUnitOf(val.d);
    if (v == null || !u || u === dimsUnit) continue;
    if (!dimsVals.some((x) => eqNum(x, v))) continue;
    cands.push({ key, v, d: val.d, u, range: isRange(val.d), decimal: !Number.isInteger(v), keyU: keyUnit(key) });
  }
  if (!cands.length) return out;

  // mitu eri väärtust SAMAS vale-ühiku suunas → süsteemne (mitu dimensioonivälja korraga valesti)
  const byDir = {};
  for (const c of cands) {
    if (c.range) continue;
    (byDir[c.u] = byDir[c.u] || new Set()).add(c.v);
  }

  let newSpecs = specs;
  for (const c of cands) {
    const multi = byDir[c.u] && byDir[c.u].size >= 2;
    // TÕESTATAV (paranda): kümnend (juhus ~0) VÕI võti-ühik == kuva-ühik (nimest tuletatud) VÕI mitu-välja samas suunas
    const fixable = !c.range && (c.decimal || c.keyU === c.u || multi);
    if (!fixable) {
      out.weak.push({ key: c.key, d: c.d, v: c.v, specUnit: c.u, dimsUnit, reason: c.range ? "range" : "single-integer" });
      continue;
    }
    const newD = rewriteUnit(c.d, c.u, dimsUnit);
    if (newD !== c.d) {
      if (newSpecs === specs) newSpecs = { ...specs };
      newSpecs[c.key] = { ...specs[c.key], d: newD };
      out.changed = true;
      out.fixes.push({ key: c.key, from: c.d, to: newD, v: c.v, specUnit: c.u, dimsUnit, why: c.decimal ? "decimal" : (c.keyU === c.u ? "key-unit" : "multi-field") });
    }
  }
  if (out.changed) out.specs = newSpecs;
  return out;
}
