#!/usr/bin/env node
/**
 * pipeline-localized-handles.mjs — LOKALISEERITUD HANDLE'ID (BACKFILL + HOOK).
 *
 * Tarmo 2027-01-02: slug per keel (ET eestikeelne, EN puhas inglise, RU translit ladina;
 * 'vevor' kõigist väljas via title-strip), hreflang seob keeleversioonid.
 *
 * ARHITEKTUUR: product.handle = BASE (muutumatu, praegune vevor-english). Lokaliseeritud
 * handle'id = ALIASED metadata's:
 *   metadata.handle_et  ← title_et          (eestikeelne slug)
 *   metadata.handle_en  ← title_en_clean    (puhas EN-master slug)
 *   metadata.handle_ru  ← title_ru          (RU translit ladina; AINULT kui title_ru olemas)
 * Meili indekseerib need filtreeritavaks → storefront OR-match lahendab lokaliseeritud URL-i base'iks.
 *
 * HARD RULE #5: ÜKS transform (scripts/lib/localized-handle.mjs), KAKS kutsujat:
 *   - BACKFILL : --all                     (kogu korpus, ühekordne)
 *   - HOOK     : --skus /tmp/lh-new-skus.txt  (öine DELTA — import-pipeline.sh)
 * HARD RULE #14: translit tuleb keeleprofiilist (config/locales/<loc>.json .translit) — 0 koodi uue keele jaoks.
 *
 * FROZEN (Tarmo): handle genereeritakse ÜKS kord. UPDATE puudutab AINULT handle_<loc>-i, mis on
 *   praegu NULL (idempotent). Teadlik regen → --regen (kirjutab old→new 301-kaardi faili).
 *
 * SUFIKS: lokaliseeritud handle = <slug(translit(lokaliseeritud_title))>-<slug(sku)>, kus sku =
 *   SAMA sku mille base-handle kasutab (taastatud base-handle sufiksist) → kõik keeled jagavad
 *   sama uniikset sufiksit → 0 kollisiooni üle toodete (eri sku = eri sufiks).
 *
 * FAIL-LOUD:
 *   - SÜSTEEMNE (DB kättesaamatu, konteiner puudub, SQL-viga) → throw (exit != 0) → pipeline Telegram.
 *   - ÜKSIK toode (title tühi / handle > 128 / kollisioon teise toote base'iga) → SKIP + logi, EI peata.
 *
 * Kasutus:
 *   node scripts/pipeline-localized-handles.mjs --all --dry               # backfill DRY
 *   node scripts/pipeline-localized-handles.mjs --all --execute           # backfill LIVE
 *   node scripts/pipeline-localized-handles.mjs --skus /tmp/lh.txt --execute  # delta (hook)
 *   node scripts/pipeline-localized-handles.mjs --all --regen --execute   # teadlik ümbergen (301-kaart)
 *
 * Väljund (orchestraatorile): SET=<n> SKIPPED=<n> NOOP=<n> FAILED=<n>
 */

import { execFileSync } from "child_process"
import fs from "fs"
import { localizedHandle, MAX_HANDLE_LEN } from "./lib/localized-handle.mjs"

// ── argumendid ───────────────────────────────────────────────────────────────
const argv = process.argv.slice(2)
const has = (f) => argv.includes(f)
const val = (f) => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : "" }
const EXECUTE = has("--execute")
const ALL = has("--all")
const REGEN = has("--regen")              // teadlik ümbergen: kirjutab üle + 301-kaart
const SKUS_FILE = val("--skus")
const TOUCHED_OUT = val("--touched-out") || "/tmp/lh-touched-skus.txt"
const REDIRECT_MAP = val("--redirect-out") || "/tmp/lh-301-map.json"
const SAMPLES = parseInt(val("--samples") || "8", 10)

// Keel → lähteväli metadata's (HARD RULE #14: uus keel = uus rida siia + profiil-fail).
const LOCALE_SOURCE = { et: "title_et", en: "title_en_clean", ru: "title_ru" }
const LOCALES = Object.keys(LOCALE_SOURCE)

// HARD RULE #9: DB-write → stack-lukk. DRY EI lukusta.
import { acquireStackLock } from "./lib/stack-lock.mjs"
if (EXECUTE) {
  try { acquireStackLock({ holder: "pipeline-localized-handles", waitMs: Number(process.env.XL_DBWRITE_WAIT_MS) || 60_000 }) }
  catch (e) { console.error(`🔒 stack-lukk (deploy käib?): ${e.message}`); process.exit(1) }
}
if (!ALL && !SKUS_FILE) { console.error("❌ vaja kas --all VÕI --skus <fail>"); process.exit(2) }

const BACKUP_TABLE = "localized_handle_backup"

// ── DB-konteiner (dünaamiline) ────────────────────────────────────────────────
const DB_NAME = process.env.DB_NAME || (() => {
  try {
    const names = execFileSync("docker", ["ps", "--format", "{{.Names}}"], { encoding: "utf8" }).split("\n")
    return names.find((n) => /^db-k33g/.test(n.trim()) && !/worker/.test(n))?.trim() || ""
  } catch { return "" }
})()
if (!DB_NAME) { console.error("❌ db-k33g konteinerit ei leitud (docker ps) — SÜSTEEMNE"); process.exit(1) }

function psql(sql, { capture = true } = {}) {
  try {
    const out = execFileSync(
      "docker", ["exec", "-i", DB_NAME, "psql", "-U", "xlmarket", "-d", "xlmarket", "-tA", "-v", "ON_ERROR_STOP=1", "-f", "-"],
      { input: sql, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 },
    )
    return capture ? out : ""
  } catch (e) {
    const msg = String(e.stderr || e.message || e)
    throw new Error(`psql nurjus (SÜSTEEMNE): ${msg.slice(0, 300)}`)
  }
}

console.log(`=== LOKALISEERITUD HANDLE'ID (${EXECUTE ? "EXECUTE" : "DRY-RUN"}) · ${ALL ? "BACKFILL --all" : "DELTA --skus"}${REGEN ? " · REGEN(301)" : " · FROZEN"} ===`)
console.log(`  db=${DB_NAME} · keeled=${LOCALES.join(",")} · maxlen=${MAX_HANDLE_LEN}`)

// ── sihtread ──────────────────────────────────────────────────────────────────
// Toome: id, base handle, title_et/title_en_clean/title_ru, olemas-handle_<loc>, variantide sku-d.
const SELECT_COLS =
  `p.id,
   p.handle AS base_handle,
   p.metadata->>'title_et'       AS title_et,
   p.metadata->>'title_en_clean' AS title_en_clean,
   p.metadata->>'title_ru'       AS title_ru,
   p.metadata->>'handle_et'      AS handle_et,
   p.metadata->>'handle_en'      AS handle_en,
   p.metadata->>'handle_ru'      AS handle_ru,
   COALESCE((SELECT array_agg(v.sku) FROM product_variant v WHERE v.product_id = p.id AND v.deleted_at IS NULL AND v.sku IS NOT NULL), '{}') AS skus`

let selectSql
if (ALL) {
  selectSql =
    `SELECT row_to_json(t) FROM (
       SELECT ${SELECT_COLS} FROM product p WHERE p.deleted_at IS NULL AND p.status = 'published'
     ) t;`
} else {
  if (!fs.existsSync(SKUS_FILE)) { console.error(`❌ --skus fail puudub: ${SKUS_FILE}`); process.exit(1) }
  const skus = fs.readFileSync(SKUS_FILE, "utf8").split("\n").map((s) => s.trim()).filter(Boolean)
  console.log(`  delta: ${skus.length} SKU nimekirjas (${SKUS_FILE})`)
  if (skus.length === 0) { console.log("  0 SKU deltas → vahele\nSET=0\nSKIPPED=0\nNOOP=0\nFAILED=0"); process.exit(0) }
  const jsonArr = JSON.stringify(skus)
  selectSql =
    `SELECT row_to_json(t) FROM (
       SELECT DISTINCT ${SELECT_COLS}
       FROM product p
       JOIN product_variant v2 ON v2.product_id = p.id AND v2.deleted_at IS NULL
       JOIN (SELECT jsonb_array_elements_text($JSON$${jsonArr}$JSON$::jsonb) AS sku) s ON s.sku = v2.sku
       WHERE p.deleted_at IS NULL AND p.status = 'published'
     ) t;`
}

const rows = psql(selectSql).split("\n").map((l) => l.trim()).filter(Boolean).map((l) => JSON.parse(l))
console.log(`  sihtread DB-st: ${rows.length}`)

// ── olemas-base-handle'id kollisiooni-kontrolliks (lokaliseeritud ei tohi kattuda TEISE toote base'iga) ──
const existingBase = new Set()
for (const r of rows) if (r.base_handle) existingBase.add(r.base_handle)
// --all puhul on kõik base'id käes; delta puhul toome kõik base'id eraldi (kollisioon võib olla korpuses väljaspool deltat).
if (!ALL) {
  const allBase = psql(`SELECT p.handle FROM product p WHERE p.deleted_at IS NULL AND p.handle IS NOT NULL;`)
  for (const h of allBase.split("\n").map((s) => s.trim()).filter(Boolean)) existingBase.add(h)
}

// slug(sku) taastamine base-handle sufiksist: base = <titleslug>-<slug(sku)>.
// Leia variant-sku, mille base_handle lõpeb '-'+slug(sku)-ga → tagasta SEE raw sku (localizedHandle re-slugib).
import { slugify } from "./lib/localized-handle.mjs"
function skuForBase(baseHandle, skus) {
  if (!baseHandle) return null
  // eelista pikimat sobivat sufiksit (väldib lühi-sku vale-matchi)
  let best = null, bestLen = -1
  for (const sku of skus || []) {
    const s = slugify(sku, 200)
    if (!s) continue
    if (baseHandle === s || baseHandle.endsWith("-" + s)) {
      if (s.length > bestLen) { best = sku; bestLen = s.length }
    }
  }
  return best
}

// ── rakenda transform ───────────────────────────────────────────────────────
const changed = []   // { id, locale, field, handle, old(base) }
const skipped = []   // { id, locale, reason }
const redirects = [] // { from(base), to(localized), locale } — 301-kaart
let noop = 0
for (const r of rows) {
  const sku = skuForBase(r.base_handle, r.skus)
  if (!sku) { skipped.push({ id: r.id, locale: "*", reason: "sku-sufiksit ei leitud base-handle'ist" }); continue }
  for (const loc of LOCALES) {
    const already = r[`handle_${loc}`]
    if (already && !REGEN) { noop++; continue }          // FROZEN: juba olemas → ei puutu
    const srcTitle = r[LOCALE_SOURCE[loc]]
    if (!srcTitle || !String(srcTitle).trim()) { noop++; continue }  // lähteväli puudub (nt title_ru enne RU-launchi)
    const h = localizedHandle(srcTitle, sku, loc)
    if (!h) { skipped.push({ id: r.id, locale: loc, reason: `localizedHandle null (tühi/liiga pikk >${MAX_HANDLE_LEN})` }); continue }
    // kollisioon: ei tohi kattuda TEISE toote base-handle'iga (sama sku → sama sufiks → eri toode võimatu, aga kontrolli)
    if (existingBase.has(h) && h !== r.base_handle) { skipped.push({ id: r.id, locale: loc, reason: `kollisioon base-handle'iga '${h}'` }); continue }
    if (already === h) { noop++; continue }              // regen aga identne → no-op
    changed.push({ id: r.id, locale: loc, field: `handle_${loc}`, handle: h, base: r.base_handle })
    if (REGEN && already && already !== h) redirects.push({ from: already, to: h, locale: loc })
  }
}

console.log(`  SET teeks: ${changed.length} · SKIP: ${skipped.length} · no-op (frozen/puudub): ${noop}`)
const byLoc = {}
for (const c of changed) byLoc[c.locale] = (byLoc[c.locale] || 0) + 1
console.log(`  keeleti: ${LOCALES.map((l) => `${l}=${byLoc[l] || 0}`).join(" · ")}`)
if (changed.length) {
  console.log(`  — näidised:`)
  for (const c of changed.slice(0, SAMPLES)) console.log(`     [${c.locale}] base="${c.base?.slice(0, 40)}" → ${c.field}="${c.handle.slice(0, 50)}"`)
}
if (skipped.length) {
  console.log(`  — SKIP:`)
  for (const s of skipped.slice(0, SAMPLES)) console.log(`     ⏭  ${s.id} [${s.locale}] ${s.reason}`)
}

let failed = 0
if (!EXECUTE) {
  console.log(`  [DRY] EI kirjuta. (--execute seaks ${changed.length} handle'it)`)
} else if (changed.length === 0) {
  console.log(`  0 seatavat → kirjutust pole (steady-state / kõik frozen)`)
} else {
  // flat-payload = üks rida per (toode,keel) → backup-INSERT jaoks.
  // UPDATE: jsonb_object_agg GRUPEERIB flat-read toote kaupa → üks rida per toode → metadata || patch
  // rakendab KÕIK keeled ühe reaga. (Varem jsonb_set per rida FROM-klauslis uuendas iga sihtrea vaid
  // KORRA → kui tootel mitu keelt, rakendus ainult üks → 20356≠40670 bug 2027-01-02.)
  const flatPayload = JSON.stringify(changed.map((c) => ({ id: c.id, field: c.field, handle: c.handle })))
  const expectedProducts = new Set(changed.map((c) => c.id)).size
  const writeSql =
    `BEGIN;
     CREATE TABLE IF NOT EXISTS ${BACKUP_TABLE} (
       product_id text NOT NULL, locale text NOT NULL, old_handle text, new_handle text NOT NULL,
       set_at timestamptz DEFAULT now(), PRIMARY KEY (product_id, locale, new_handle)
     );
     INSERT INTO ${BACKUP_TABLE} (product_id, locale, old_handle, new_handle)
       SELECT d.id, substring(d.field from 'handle_(..)'),
              p.metadata->>d.field, d.handle
       FROM jsonb_to_recordset($JSON$${flatPayload}$JSON$::jsonb) AS d(id text, field text, handle text)
       JOIN product p ON p.id = d.id
       ON CONFLICT (product_id, locale, new_handle) DO NOTHING;
     WITH upd AS (
       UPDATE product p
       SET metadata = COALESCE(p.metadata, '{}'::jsonb) || agg.patch,
           updated_at = now()
       FROM (
         SELECT d.id, jsonb_object_agg(d.field, to_jsonb(d.handle)) AS patch
         FROM jsonb_to_recordset($JSON$${flatPayload}$JSON$::jsonb) AS d(id text, field text, handle text)
         GROUP BY d.id
       ) agg
       WHERE p.id = agg.id
       RETURNING p.id
     )
     SELECT 'SET_APPLIED=' || count(*)::text FROM upd;
     COMMIT;`
  let appliedRaw
  try { appliedRaw = psql(writeSql) }
  catch (e) { console.error(`❌ ${e.message}`); process.exit(1) }
  const appliedProducts = parseInt((appliedRaw.match(/SET_APPLIED=(\d+)/) || [])[1] || "0", 10)
  if (appliedProducts !== expectedProducts) {
    // Meie enda SELECT garanteerib id-de olemasolu → ebakõla = süsteemne (concurrent delete?). FAIL-LOUD.
    console.error(`❌ SÜSTEEMNE: oodatud ${expectedProducts} toodet, uuendatud ${appliedProducts} — transaktsioon tehtud, aga ebakõla (concurrent delete?)`)
    process.exit(1)
  }
  console.log(`  ✅ kirjutatud: ${changed.length} handle-välja (${appliedProducts} toodet; backup: ${BACKUP_TABLE})`)
  failed = 0

  // puudutatud SKU-d Meili-reindeksiks
  const touchedSkus = [...new Set(rows.filter((r) => changed.some((c) => c.id === r.id)).flatMap((r) => r.skus || []))]
  try { fs.writeFileSync(TOUCHED_OUT, touchedSkus.join("\n") + "\n") ; console.log(`  📝 puudutatud SKU-d → ${TOUCHED_OUT} (${touchedSkus.length})`) } catch {}
  if (REGEN && redirects.length) {
    try { fs.writeFileSync(REDIRECT_MAP, JSON.stringify(redirects, null, 2)); console.log(`  🔁 301-kaart → ${REDIRECT_MAP} (${redirects.length})`) } catch {}
  }
}

console.log(`SET=${EXECUTE ? changed.length - failed : 0}`)
console.log(`SKIPPED=${skipped.length}`)
console.log(`NOOP=${noop}`)
console.log(`FAILED=${failed}`)
