#!/usr/bin/env node
// en-master-strip-run.mjs — sihitud $0 deterministlik loend-bug STRIP live clean-tekstile.
//
// Parandab addMetric loend-bugi JÄÄGI: "12, 18, 24, and 76.2 cm (30 inches)" → "...and 30 inches"
// (ainult viimane loend-element teisendati → mixed-unit; strip taastab järjekindla imperiaal-loendi).
//
// SSoT transform = scripts/lib/en-master-strip-listbug.mjs (stripListBug). HARD RULE #5:
//   - BACKFILL = see runner (jääk-korpus, ühekordne).
//   - HOOK = addMetric loend-bug fail-closed fix (commit 8f3636ba) juba torus — uued tooted EI saa enam loend-bugi.
//
// Töötab AINULT clean-tekstil (title_en_clean + description_en_clean). FP-kaitse (≥2 prefiks-arvu)
// on ehitatud LISTBUG_RE-sse → "Model 3, 45.7 cm (18 in)" EI puututa.
//
// Kasutus:  node scripts/en-master-strip-run.mjs [--execute] [--ids a,b,c]
//   ilma --execute → DRY (näitab mida muudaks, ei kirjuta).
//   --ids puudub   → skännib KOGU korpuse (clean väljad).
//
// DB-write → stack-lock + undo-ledger + Telegram (HARD RULE #6/#9). Embargo 02:45–04:30 EET.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { stripListBug } from './lib/en-master-strip-listbug.mjs';
import { acquireStackLock } from './lib/stack-lock.mjs';

const EXECUTE = process.argv.includes('--execute');
const idsArg = (process.argv.find(a => a.startsWith('--ids=')) || '').slice('--ids='.length)
  || (process.argv.includes('--ids') ? process.argv[process.argv.indexOf('--ids') + 1] : '');
const ONLY_IDS = idsArg ? idsArg.split(',').map(s => s.trim()).filter(Boolean) : null;

function dbContainer() {
  const names = execFileSync('docker', ['ps', '--format', '{{.Names}}'], { encoding: 'utf8' })
    .split('\n').filter(Boolean);
  const db = names.find(n => n.startsWith('db-k33g'));
  if (!db) throw new Error('db-k33g konteinerit ei leitud');
  return db;
}
function psql(db, sql) {
  return execFileSync('docker', ['exec', '-i', db, 'psql', '-U', 'xlmarket', '-d', 'xlmarket',
    '-tA', '-F', '\t', '-v', 'ON_ERROR_STOP=1'], { input: sql, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
}
function dollarTag(texts) {
  for (let i = 0; i < 1000; i++) { const t = `$XL${i}$`; if (!texts.some(x => x.includes(t))) return t; }
  throw new Error('dollar-tag valik ebaõnnestus');
}

const DB = dbContainer();

// 1. Loe kandidaadid (clean väljad, kus on metric+imperiaal-sulg)
let where = `(metadata->>'title_en_clean' ~ '[0-9]\\s*(cm|mm|m)\\s*\\([^)]*(in|inch|inches|ft|foot|feet|")'
    OR metadata->>'description_en_clean' ~ '[0-9]\\s*(cm|mm|m)\\s*\\([^)]*(in|inch|inches|ft|foot|feet|")')
    AND deleted_at IS NULL`;
if (ONLY_IDS) {
  const inlist = ONLY_IDS.map(id => `'${id.replace(/'/g, "''")}'`).join(',');
  where = `id IN (${inlist}) AND deleted_at IS NULL`;
}
const rows = psql(DB, `SELECT id,
  COALESCE(metadata->>'title_en_clean',''),
  COALESCE(metadata->>'description_en_clean','')
  FROM product WHERE ${where};`).split('\n').filter(Boolean);

// 2. Klassifitseeri (stripListBug hits>0)
const changes = []; // {id, field, before, after}
for (const ln of rows) {
  const [id, title, desc] = ln.split('\t');
  for (const [field, val] of [['title_en_clean', title || ''], ['description_en_clean', desc || '']]) {
    const r = stripListBug(val);
    if (r.hits > 0 && r.out !== val) changes.push({ id, field, before: val, after: r.out });
  }
}

console.log(`Kandidaate: ${rows.length} · loend-bug muudatusi: ${changes.length}`);
for (const c of changes) {
  console.log(`  ${c.id} [${c.field}]`);
  const i = c.before.search(/\d+(?:\.\d+)?\s*(cm|mm|m)\s*\([^)]*(in|inch|ft|")/i);
  console.log(`     ENNE : …${c.before.slice(Math.max(0, i - 45), i + 25)}…`);
  const j = c.after.search(/\d+(?:\.\d+)?\s*(in|inch|ft|")/i);
  console.log(`     PÄRAST: …${c.after.slice(Math.max(0, j - 55), j + 15)}…`);
}

if (!changes.length) { console.log('Midagi muuta pole.'); process.exit(0); }
if (!EXECUTE) { console.log('\n[DRY] --execute puudub, ei kirjutata.'); process.exit(0); }

// 3. Embargo-kontroll (02:45–04:30 EET = UTC+2 talvel... host CET UTC+1; kasuta host-kella)
const now = new Date();
const hm = now.getHours() * 60 + now.getMinutes();
if (hm >= 165 && hm <= 270) { console.error('EMBARGO 02:45–04:30 — ei kirjuta.'); process.exit(2); }

// 4. stack-lock
const release = await acquireStackLock({ holder: 'en-master-strip-run', waitMs: 60000 });
try {
  // 5. Undo-ledger ENNE kirjutamist
  const tsStamp = now.toISOString().replace(/[:.]/g, '-');
  const ledgerDir = '/opt/eumotors-tasks/reports';
  const ledger = path.join(ledgerDir, `en-master-strip-undo-${tsStamp}.json`);
  fs.writeFileSync(ledger, JSON.stringify({ ts: now.toISOString(), changes }, null, 2));
  console.log(`Undo-ledger: ${ledger}`);

  // 6. Kirjuta transaktsioonis (dollar-quoted, FP-kaitse regexis)
  const tag = dollarTag(changes.map(c => c.after));
  let sql = 'BEGIN;\n';
  for (const c of changes) {
    sql += `UPDATE product SET metadata = jsonb_set(metadata, '{${c.field}}', to_jsonb(${tag}${c.after}${tag}::text)) WHERE id = '${c.id.replace(/'/g, "''")}';\n`;
  }
  sql += 'COMMIT;\n';
  const out = psql(DB, sql);
  const updated = (out.match(/UPDATE 1/g) || []).length;
  console.log(`DB UPDATE: ${updated}/${changes.length}`);
  if (updated !== changes.length) throw new Error(`oodatud ${changes.length}, sai ${updated}`);

  // 7. Telegram (undo-faili viide, väärtusi EI logi)
  try {
    const ids = [...new Set(changes.map(c => c.id))].join(', ');
    execFileSync('bash', ['scripts/lib/notify-telegram.sh',
      `✅ EN-master loend-bug STRIP: ${updated} clean-välja parandatud (${ids}). Undo: ${path.basename(ledger)}`],
      { env: process.env, cwd: '/opt/xlmarket-github' });
  } catch (e) { console.error('Telegram hoiatus:', e.message); }

  console.log('VALMIS.');
} finally {
  release();
}
