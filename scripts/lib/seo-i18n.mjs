// scripts/lib/seo-i18n.mjs
// taxonomy_node_seo ROW-PER-LOCALE SSoT (HARD RULE #14: uus keel = tõlke-rida, 0 koodimuudatust;
// HARD RULE #5: üks transform, kõik kutsujad). Migration 012 normaliseeris veeru-per-locale
// (description_et/_en/tagline_et/_en) → ridadeks (node_id, locale, description, tagline, ...).
//
// KIRJUTAJAD (classify-etapp2-create · l3-create-engine · en-pack-backfill · en-pack-undo ·
//   grab-bag-split-execute) kasutavad seoValueTuples() + SEO_INSERT_COLS + SEO_CONFLICT*.
// LUGEJAD (genyM · gen-category-tree) kasutavad seoPivotSelectSql() + flattenSeoRow().
//
// Assets-objekt kannab endiselt FLAT võtmeid (description_et, description_en, description_ru,
//   tagline_et, …) — generaator toodab neid; helper tuletab locale'd dünaamiliselt võtmetest.

const esc = (s) => String(s).replace(/'/g, "''");
// NULL tühjale/puuduvale; muidu SQL-string.
export const sqN = (s) => (s == null || s === "") ? "NULL" : `'${esc(s)}'`;
const sqS = (s) => `'${esc(s)}'`;

export const SEO_INSERT_COLS = "node_id, locale, description, tagline, source_batch, seo_gate_pass";

// UPSERT: olemas-rida kirjutatakse üle (LOODAVAD + backfill + hook).
export const SEO_CONFLICT_UPDATE =
  "ON CONFLICT (node_id, locale) DO UPDATE SET description=EXCLUDED.description, tagline=EXCLUDED.tagline, " +
  "source_batch=EXCLUDED.source_batch, seo_gate_pass=EXCLUDED.seo_gate_pass, updated_at=now()";
// Olemas-live head EI kirjutata üle (routed-to-olemasolev L3).
export const SEO_CONFLICT_NOTHING = "ON CONFLICT (node_id, locale) DO NOTHING";

// Tuletab locale-koodid assets-objekti description_<loc>/tagline_<loc> võtmetest.
export function localesInAssets(assets) {
  const set = new Set();
  for (const k of Object.keys(assets || {})) {
    const m = /^(?:description|tagline)_([a-z]{2,3})$/.exec(k);
    if (m) set.add(m[1]);
  }
  return [...set];
}

// assets → VALUES-tuple-stringid, üks per locale, millel on description VÕI tagline.
// nodeId + batch + gatePass kõigile ühised. Tühjad locale'd jäetakse vahele.
export function seoValueTuples(nodeId, assets, batch, gatePass = true) {
  const out = [];
  for (const loc of localesInAssets(assets)) {
    const desc = assets[`description_${loc}`];
    const tag = assets[`tagline_${loc}`];
    if ((desc == null || desc === "") && (tag == null || tag === "")) continue;
    out.push(`(${sqS(nodeId)}, ${sqS(loc)}, ${sqN(desc)}, ${sqN(tag)}, ${sqN(batch)}, ${gatePass ? "true" : "false"})`);
  }
  return out;
}

// LUGEJA: pivot ridadest ühe rea node kohta: { handle, seo: {description_<loc>, tagline_<loc>, …} }.
// jsonb_object_agg iga locale → võti automaatselt (0 hardcode). inListOrNull = SQL IN-loend või null (kõik).
export function seoPivotSelectSql(inListOrNull) {
  const where = inListOrNull ? `WHERE pc.handle IN (${inListOrNull})` : "";
  return `SELECT coalesce(json_agg(t),'[]') FROM (
    SELECT pc.handle,
      coalesce(jsonb_object_agg('description_'||s.locale, s.description) FILTER (WHERE s.description IS NOT NULL), '{}'::jsonb)
      || coalesce(jsonb_object_agg('tagline_'||s.locale, s.tagline) FILTER (WHERE s.tagline IS NOT NULL), '{}'::jsonb) AS seo
    FROM taxonomy_node_seo s JOIN product_category pc ON pc.id = s.node_id ${where}
    GROUP BY pc.handle
  ) t;`;
}

// seoPivotSelectSql rida → flat objekt {handle, description_et, description_en, description_ru, tagline_*}.
export function flattenSeoRow(r) {
  return { handle: r.handle, ...(r.seo || {}) };
}
