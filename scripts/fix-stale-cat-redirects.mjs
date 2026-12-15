#!/usr/bin/env node
/**
 * fix-stale-cat-redirects.mjs — kustuta slug_redirect read, mille from_slug on ELUS kategooria.
 *
 * INVARIANT: elus (deleted_at IS NULL) kategooria handle EI TOHI olla slug_redirect-i allikas.
 * Muidu edge-middleware 301-redirectib selle kategooria mujale → kategooria on vaikselt NÄHTAMATU.
 *
 * JUURPÕHJUS (2026-12-15): A2 lõi 13 L3 handle'itega, millel oli 2026-11-18 `deprecate`-redirect
 * (varasem merge/cleanup) → kõik 13 uut L3 301→L2-vanem. + 2 vana kategooriat (golfiauto, patarei)
 * olid nähtamatud alates 2026-11-18. Püsiv hook on create-l3.mjs-is (kustutab kollisiooni loomisel);
 * see tööriist koristab olemasoleva triivi + on korratav invariant-fixer.
 *
 * Usage:
 *   node scripts/fix-stale-cat-redirects.mjs            # DRY: loetle read, EI kirjuta
 *   node scripts/fix-stale-cat-redirects.mjs --execute  # LIVE: stack-lock + DELETE + undo + Telegram
 *
 * EI regenereeri slug-redirects.generated.json ega redeploy — see toimub coolify-deploy.sh regen-sammus
 * (kutsuja vastutab deploy'st). DELETE puudutab AINULT vananenud redirecte, kategooriaid EI puutu.
 */
import { execSync } from 'node:child_process';
import fs from 'node:fs';

const EXECUTE = process.argv.includes('--execute');
const REPO = '/opt/xlmarket-github';
const TS = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const UNDO = `/opt/eumotors-tasks/reports/stale-cat-redirects-undo-${TS}.json`;

const DB = execSync(`docker ps --format '{{.Names}}' | grep '^db-k33g' | head -1`).toString().trim();
if (!DB) { console.error('no db container'); process.exit(1); }
function psql(sql) { return execSync(`docker exec -i "${DB}" psql -U xlmarket -d xlmarket -tA -F'\t' -v ON_ERROR_STOP=1`, { input: sql, maxBuffer: 64 * 1024 * 1024 }).toString(); }

// ---- leia vananenud read: from_slug = elus kategooria handle ----
const SEL = `SELECT sr.from_slug, sr.to_slug, sr.reason, sr.created_at::text
  FROM slug_redirect sr
  JOIN product_category pc ON pc.handle = sr.from_slug AND pc.deleted_at IS NULL
  WHERE sr.expires_at IS NULL OR sr.expires_at > NOW()
  ORDER BY sr.from_slug;`;
const rows = psql(SEL).split('\n').map(l => l.trim()).filter(Boolean)
  .map(l => { const [from_slug, to_slug, reason, created_at] = l.split('\t'); return { from_slug, to_slug, reason, created_at }; });

console.log(`Vananenud redirecte (from_slug = elus kategooria): ${rows.length}\n`);
for (const r of rows) console.log(`  ${r.from_slug}\n    → ${r.to_slug}  [${r.reason}, ${r.created_at.slice(0, 10)}]`);

if (!rows.length) { console.log('\n✓ Puhas — 0 vananenud redirecti. Midagi teha pole.'); process.exit(0); }

if (!EXECUTE) { console.log(`\n[DRY] EI kustutatud. --execute kustutab need ${rows.length} rida (stack-lock + undo + Telegram).`); process.exit(0); }

// ---- EXECUTE: stack-lock + DELETE + undo ----
const { acquireStackLock } = await import(`${REPO}/scripts/lib/stack-lock.mjs`);
const release = await acquireStackLock({ holder: 'fix-stale-cat-redirects', waitMs: Number(process.env.XL_DBWRITE_WAIT_MS) || 60_000 });
try {
  const inList = rows.map(r => `'${r.from_slug.replace(/'/g, "''")}'`).join(',');
  const before = +psql(`SELECT count(*) FROM slug_redirect sr JOIN product_category pc ON pc.handle=sr.from_slug AND pc.deleted_at IS NULL;`).trim();
  psql(`BEGIN;
    DELETE FROM slug_redirect WHERE from_slug IN (${inList})
      AND from_slug IN (SELECT handle FROM product_category WHERE deleted_at IS NULL);
    COMMIT;`);
  const after = +psql(`SELECT count(*) FROM slug_redirect sr JOIN product_category pc ON pc.handle=sr.from_slug AND pc.deleted_at IS NULL;`).trim();
  fs.writeFileSync(UNDO, JSON.stringify({ ts: TS, deleted: rows.length, before, after, rows }, null, 2));
  console.log(`\nEXECUTE: kustutatud ${rows.length} vananenud redirecti (elus-kat allikas ${before}→${after}). undo → ${UNDO}`);
  if (after !== 0) { console.error(`🔴 OODATUD after=0, aga after=${after} — kontrolli!`); }
  // undo-käsk: taasta read undo-failist
  console.log(`Undo: psql INSERT undo-failist (${UNDO}).`);
  // Telegram (ei saladusi)
  try {
    const { sendTelegram } = await import(`${REPO}/scripts/lib/spend-guard.mjs`);
    await sendTelegram(`🧭 XL slug-redirect fix: kustutatud ${rows.length} vananenud redirecti (elus kategooria oli 301-allikas → nähtamatu). elus-kat-allikas ${before}→${after}. undo olemas. Hook create-l3.mjs-is hoiab tuleviku puhtana.`);
  } catch (e) { console.error('telegram skip:', e.message); }
} finally {
  release();
}
