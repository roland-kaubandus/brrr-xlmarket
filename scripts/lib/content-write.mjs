#!/usr/bin/env node
// content-write.mjs — SISU-KIRJUTUSE SSoT (HARD RULE #5: sama write backfill + hook).
//
// Kirjutab generaatori väljundi product.metadata'sse TURVALISELT:
//   - BACKUP: jagatud tabel content_gen_backup_20260825 (vanad ET-väljad, ON CONFLICT DO NOTHING).
//   - IDEMPOTENT: content_gen_hash = hash(EN-allikas + generaatori-versioon). Re-run jätab
//     muutumatu-hash tooted vahele (WHERE hash IS DISTINCT FROM). Topelt-kirjutus võimatu.
//   - SELLING-POINT MAPPING: massiiv selling_points_et → selling_point_1_et..N_et (reader ootab
//     nummerdatud võtmeid, [route.ts]). Üle jäävad slotid (N+1..5) KUSTUTATAKSE (vana tõlke jääk maha).
//   - Kirjutab: title_et, description_et, selling_point_N_et, sanitized_rich_description_et.
//     EN baseline (product.title/description) EI muutu — jääb fallback'iks.

import fs from 'node:fs';
import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

export const GEN_VERSION = 'cg-v1';          // tõsta kui prompt/skeem oluliselt muutub → regen
export const BACKUP_TABLE = 'content_gen_backup_20260825';
const MAX_SP = 5;                             // reader loeb selling_point_1..5_<locale>
const SP_KEYS = Array.from({ length: MAX_SP }, (_, i) => `selling_point_${i + 1}_et`);

// HARD RULE #14 — locale-parameetrid. writeKeys('et') annab PRÄEGU-identsed võtmed/tabeli (0 ET-muudatust).
//  - ET: hash=content_gen_hash, backup=content_gen_backup_20260825 (ajalooline, päris-andmega) → muutumatu.
//  - muu keel (ru…): hash=content_gen_hash_<loc>, eraldi backup-tabel → sõltumatu idempotentsus per keel.
// Backup-tabeli veerunimed (old_title_et jne) on AJALOOLISED SILDID — mitte-ET korral hoiavad sihtkeele väärtusi.
export function writeKeys(locale = 'et') {
  return {
    locale,
    title: `title_${locale}`,
    description: `description_${locale}`,
    rich: `sanitized_rich_description_${locale}`,
    spKeys: Array.from({ length: MAX_SP }, (_, i) => `selling_point_${i + 1}_${locale}`),
    hashKey: locale === 'et' ? 'content_gen_hash' : `content_gen_hash_${locale}`,
    versionKey: locale === 'et' ? 'content_gen_version' : `content_gen_version_${locale}`,
    backupTable: locale === 'et' ? BACKUP_TABLE : `content_gen_backup_${locale}`,
  };
}

// ---- DB helpers (dünaamiline konteineri-nimi) ----
export function dbContainer() {
  const names = execFileSync('docker', ['ps', '--format', '{{.Names}}'], { encoding: 'utf8' });
  const c = names.split('\n').find(n => n.startsWith('db-k33g'));
  if (!c) throw new Error('db-k33g konteinerit ei leitud');
  return c.trim();
}
function runSqlFile(sqlText) {
  const c = dbContainer();
  const host = path.join(os.tmpdir(), `cg-write-${process.pid}-${Date.now()}.sql`);
  fs.writeFileSync(host, sqlText);
  try {
    execFileSync('docker', ['cp', host, `${c}:/tmp/cg-write.sql`], { stdio: 'pipe' });
    const out = execFileSync('docker', ['exec', '-i', c, 'psql', '-U', 'xlmarket', '-d', 'xlmarket',
      '-v', 'ON_ERROR_STOP=1', '-f', '/tmp/cg-write.sql'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    return out;
  } finally { try { fs.unlinkSync(host); } catch {} }
}
export function psqlJSON(sql) {
  // SQL stdin-ist (-f -) — väldib MAX_ARG_STRLEN (128KB) piiri suurte IN-loendite juures (18745 id).
  const c = dbContainer();
  const out = execFileSync('docker', ['exec', '-i', c, 'psql', '-U', 'xlmarket', '-d', 'xlmarket',
    '-tA', '-v', 'ON_ERROR_STOP=1', '-f', '-'], { input: sql, encoding: 'utf8', maxBuffer: 768 * 1024 * 1024 });
  return out.split('\n').filter(Boolean).map(l => JSON.parse(l));
}

// ---- Allikas-hash (idempotentsus + stale-detection) ----
// EN-lähte-väljad, mille põhjal sisu genereeriti. Muutub allikas → hash muutub → regen.
export function sourceHash(product) {
  const parts = [
    product.title || '', product.description || '',
    product.sanitized_rich_description || '',
    typeof product.specs === 'string' ? product.specs : JSON.stringify(product.specs || ''),
    GEN_VERSION,
  ].join('');
  return crypto.createHash('sha256').update(parts).digest('hex').slice(0, 16);
}

// ---- Backup-tabel (locale-kohane) ----
export function ensureBackupTable(locale = 'et') {
  const table = writeKeys(locale).backupTable;
  runSqlFile(`CREATE TABLE IF NOT EXISTS ${table} (
    id text PRIMARY KEY,
    old_title_et text,
    old_description_et text,
    old_selling_points jsonb,
    old_rich_et text,
    old_content_gen_hash text,
    backed_at timestamptz DEFAULT now()
  );`);
}

// ---- SQL-literal (standard_conforming_strings=on → ainult ' vajab doublimist) ----
const q = (s) => `'${String(s).replace(/'/g, "''")}'`;
const qJson = (o) => `'${JSON.stringify(o).replace(/'/g, "''")}'`;

// ---- content → metadata patch (locale-kohane) ----
export function buildPatch(product, content, locale = 'et') {
  const k = writeKeys(locale);
  const patch = {
    [k.title]: content[`title_${locale}`] || '',
    [k.description]: content[`description_${locale}`] || '',
    [k.rich]: content[`sanitized_rich_description_${locale}`] || '',
    [k.hashKey]: sourceHash(product),
    [k.versionKey]: GEN_VERSION,
  };
  const sp = Array.isArray(content[`selling_points_${locale}`]) ? content[`selling_points_${locale}`].slice(0, MAX_SP) : [];
  sp.forEach((s, i) => { patch[k.spKeys[i]] = String(s); });
  // slotid, mida uus sisu EI kata → kustuta (vana tõlke/sisu jääk maha)
  const delKeys = k.spKeys.slice(sp.length);
  return { patch, delKeys };
}

// ---- Filtreeri: ainult tooted, mille hash on muutunud (idempotent skip) ----
// Sisend: [{id,...}]. Väljund: {toWrite:[...], skipped:n}. Loeb DB-st praeguse content_gen_hash (locale-kohane).
export function filterNeedsGen(products, locale = 'et') {
  if (!products.length) return { toWrite: [], skipped: 0 };
  const k = writeKeys(locale);
  const ids = products.map(p => p.id);
  const rows = psqlJSON(`SELECT json_build_object('id', id, 'h', metadata->>${q(k.hashKey)})
    FROM product WHERE id IN (${ids.map(q).join(',')});`);
  const cur = new Map(rows.map(r => [r.id, r.h]));
  const toWrite = [], seen = [];
  for (const p of products) {
    if (cur.get(p.id) === sourceHash(p)) seen.push(p); else toWrite.push(p);
  }
  return { toWrite, skipped: seen.length };
}

// ---- Kirjuta partii (üks transaktsioon: backup + idempotent UPDATE) ----
// records: [{product, content}]. execute=false → DRY (loe, ära kirjuta).
export function writeRecords(records, { execute = false, locale = 'et' } = {}) {
  const k = writeKeys(locale);
  const valid = records.filter(r => r.content && r.content[`title_${locale}`]);
  if (!valid.length) return { applied: 0, backedUp: 0, considered: 0 };
  ensureBackupTable(locale);

  const ids = valid.map(r => r.product.id);
  const spArr = `ARRAY[${k.spKeys.map(q).join(',')}]`;

  // VALUES-read: (id, patch_json, del_keys_json)
  const valuesRows = valid.map(r => {
    const { patch, delKeys } = buildPatch(r.product, r.content, locale);
    return `(${q(r.product.id)}, ${qJson(patch)}::jsonb, ${qJson(delKeys)}::jsonb)`;
  }).join(',\n    ');

  const sql = `
BEGIN;
-- 1) BACKUP vanad sihtkeele-väljad (ainult read, mida veel EI ole backupitud)
INSERT INTO ${k.backupTable} (id, old_title_et, old_description_et, old_selling_points, old_rich_et, old_content_gen_hash)
SELECT p.id,
       p.metadata->>${q(k.title)},
       p.metadata->>${q(k.description)},
       (SELECT jsonb_object_agg(kk, p.metadata->kk) FROM unnest(${spArr}) AS kk WHERE p.metadata ? kk),
       p.metadata->>${q(k.rich)},
       p.metadata->>${q(k.hashKey)}
FROM product p WHERE p.id IN (${ids.map(q).join(',')})
ON CONFLICT (id) DO NOTHING;

-- 2) UPDATE: merge patch, kustuta üle-jäävad SP-slotid, idempotent hash-guard
WITH d(id, patch, del_keys) AS (VALUES
    ${valuesRows}
)
UPDATE product p
SET metadata = (
      (p.metadata || d.patch)
      - (SELECT COALESCE(array_agg(x), ARRAY[]::text[]) FROM jsonb_array_elements_text(d.del_keys) AS x)
    ),
    updated_at = now()
FROM d
WHERE p.id = d.id
  AND (p.metadata->>${q(k.hashKey)}) IS DISTINCT FROM (d.patch->>${q(k.hashKey)});

${execute ? 'COMMIT;' : 'ROLLBACK;  -- DRY'}
`;
  const out = runSqlFile(sql);
  // psql väljastab "UPDATE N" rea
  const m = out.match(/UPDATE (\d+)/);
  const applied = m ? parseInt(m[1], 10) : 0;
  const bm = out.match(/INSERT 0 (\d+)/);
  return { applied, backedUp: bm ? parseInt(bm[1], 10) : 0, considered: valid.length, dry: !execute };
}
