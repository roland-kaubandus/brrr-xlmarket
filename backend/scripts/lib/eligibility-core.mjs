// backend/scripts/lib/eligibility-core.mjs
//
// KÕLBLIKKUS-REEGLI SSoT (HARD RULE #5) — node-vaba puhas loogika.
// ÜKS reegel, KAKS kutsujat:
//   (a) scripts/lib/feed-common.mjs  collectEligible  — Google/Facebook/osta feedid (host)
//   (b) backend/scripts/index-meilisearch.mjs          — Meili `eligible` facet (avalehe slaider, konteiner)
//
// ASUKOHT backend/ all: index-meilisearch jookseb medusa KONTEINERIS (build-kontekst = backend/),
// seega SSoT-fail peab olema backend/ all + oma COPY-rida backend/Dockerfile-is (vt feed-stock/brand-derive muster).
// Repo-juure feed-common impordib siia üle (`../../backend/scripts/lib/`) — host näeb täisrepot.
//
// Node-vaba (0 importi) → sama reegel töötab nii node-skriptis kui brauseris, kui vaja.
// Reegli KUI-väljad + järjekord elavad AINULT siin. Feed-common ja indeks ei dubleeri reeglit.
//
// Väravad (järjekorras, nagu feed-common ajalooliselt):
//   1. laos (in_stock)
//   2. hind > 0 (sendid)
//   3. ET-tõlge: title_et JA description_et mittetühjad (trim + HTML-strip järel)
//   4. pilt (thumbnail) olemas
// GTIN EI OLE värav (ainult feed-stats).

/** Lihtne HTML-tag eemaldus — vaikimisi strip, kui kutsuja ei anna oma oma. */
export function stripTagsBasic(s) {
  return (s || "").toString().replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim()
}

/**
 * Tagastab kõlblikkuse-tõrke PÕHJUSE (stats-võti) või null, kui kõlblik.
 * Põhjus-stringid kattuvad feed-common stats-võtmetega: oos | noPrice | notEt | noImage.
 * @param {object} f - { inStock, priceCents, titleEt, descEt, thumbnail }
 * @param {function} [strip] - HTML-strip funktsioon (feed-common annab oma stripHtml; vaikimisi stripTagsBasic)
 * @returns {string|null}
 */
export function eligibilityReason(f, strip = stripTagsBasic) {
  // Järjekord identne feed-common collectEligible-iga (stats-võtmed ei nihku):
  if (!f.inStock) return "oos"
  if (!f.priceCents || f.priceCents <= 0) return "noPrice"
  const rawT = (f.titleEt || "").toString().trim()
  const rawD = (f.descEt || "").toString().trim()
  if (!rawT || !rawD) return "notEt"
  if (!f.thumbnail || !String(f.thumbnail).trim()) return "noImage"
  if (!strip(rawT) || !strip(rawD)) return "notEt"
  return null
}

/** Boolean-mugandus: kõlblik või mitte. */
export function isEligible(f, strip = stripTagsBasic) {
  return eligibilityReason(f, strip) === null
}
