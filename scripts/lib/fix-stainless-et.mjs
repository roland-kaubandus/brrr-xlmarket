// fix-stainless-et.mjs — deterministlik roostevaba-terase normaliseerija (SSoT, HARD RULE #5).
//
// SKOOP (AINULT stainless-viited): garbled eesti "nerts…", garbled "neostainless",
// üksik garble "Pasupüütu (...)", ja inglise "stainless steel" → kanooniline "roostevaba teras".
// Säilitab astme-prefiksi (304/201/316 — on matchi EES) ja (SUS###)/(420J2) sufiksi ning muud
// materjali-tokenid loendis (nt "+ plastik", "ja 430 raud").
//
// EI PUUTU (teadlik): "roostekindel" / "rooste-resistentne" / "roostetoholine" — need võivad
// kirjeldada TSINGITUD/galvaniseeritud rooste-kaitset (MITTE roostevaba teras) → normaliseerimine
// oleks vale. Samuti mitte-stainless inglise materjalid (Die-cast Aluminum, Carbon/Spring Steel,
// Copolymer PP, Surface Coating) — eraldi probleem, mitte see parandus.
// "inertsist" (inerts, mitte nerts) on kaitstud \b-ga (pole sõnapiiri "nerts" ees).
//
// ÜKS transform, kaks kutsujat (HARD RULE #5): backfill-runner (kogu korpus üks kord) +
// öine pipeline-hook peale [6] spec-extract (delta SKU-d). Sama kood → backfill ja hook ei lahkne.

const CANON = "roostevaba teras"

export function fixStainlessMaterial(value) {
  if (typeof value !== "string" || value.length === 0) return value
  let s = value
  // 1) garbled eesti "nerts…" (+ valikuline järgnev terase-sõna). \b kaitseb "inertsist".
  s = s.replace(/\b[Nn]erts\w*(?:\s+(?:ter[äa]s|tahl|stahl))?/g, CANON)
  // 2) garbled "neostainless" (+ valikuline "teras")
  s = s.replace(/\bneo-?stainless(?:\s+ter[äa]s)?/gi, CANON)
  // 3) inglise "stainless steel" (sh "corrosion-resistant stainless steel")
  s = s.replace(/\b(?:corrosion[\s-]*resistant\s+)?stainless\s+steel\b/gi, CANON)
  // 4) üksik teadaolev garble "Pasupüütu (roostevaba teras)" → jääb ainult kanooniline
  s = s.replace(/\bPas[uü]p\S*\s*\(\s*(roostevaba teras)\s*\)/gi, "$1")
  // koristus: topelt-tühikud
  s = s.replace(/\s{2,}/g, " ").trim()
  return s
}

// Re-skänni muster: kas väljas on veel fikseerimata stainless-garble? (backfill-järgne kontroll)
export function isStainlessGarble(value) {
  if (typeof value !== "string") return false
  return (
    /\b[Nn]erts\w*/.test(value) ||
    /\bneo-?stainless/i.test(value) ||
    /\bstainless\s+steel\b/i.test(value) ||
    /\bPas[uü]p\S*\s*\(\s*stainless/i.test(value)
  )
}
