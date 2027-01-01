// scripts/fix-stainless-backfill-2027-01-01.mjs
// Roostevaba-terase tõlkeparandus (Tarmo 2027-01-01, fix #2). DETERMINISTLIK ($0, ei LLM).
//   specs.materjal garbled/inglise stainless-viited → kanooniline "roostevaba teras".
//   Transform: lib/fix-stainless-et.mjs (SAMA kood mis öine pipeline-hook peale [6] spec-extract).
//   EI puutu roostekindel/rooste-resistentne (võib olla tsingitud) ega muid materjale.
// Undo: xl_stainless_undo (snapshot enne kirjutust). Re-skänn lõpus (garble → 0).
// HARD #5: backfill + hook (sama transform). HARD #9: stack-lukk (ei --dry). HARD #15: N/A (determin.).
//
// Käsk:  node scripts/fix-stainless-backfill-2027-01-01.mjs --dry            (kogu korpus)
//        node scripts/fix-stainless-backfill-2027-01-01.mjs --execute        (kogu korpus)
//        node scripts/fix-stainless-backfill-2027-01-01.mjs --skus <fail> --execute   (DELTA = öine hook)
//
// HARD #5: SAMA runner + SAMA transform (fix-stainless-et.mjs) teenindab backfilli (kogu korpus)
//   JA öist pipeline-hooki (--skus = delta, selle öö specita/äsja-specitud). Üks kood, kaks kutsujat.

import { execSync } from "node:child_process";
import fs from "node:fs";
import { fixStainlessMaterial, isStainlessGarble } from "./lib/fix-stainless-et.mjs";
import { acquireStackLock } from "./lib/stack-lock.mjs";

const DRY = !process.argv.includes("--execute");
const TS = "2027-01-01";
const BATCH = `stainless-${TS}`;

// --skus <fail>: delta-režiim (öine hook) — piira kandidaadid selle SKU-loendiga.
const skusIdx = process.argv.indexOf("--skus");
const SKUS_FILE = skusIdx >= 0 ? process.argv[skusIdx + 1] : null;
const DELTA_SKUS = SKUS_FILE
  ? fs.readFileSync(SKUS_FILE, "utf8").split("\n").map(s => s.trim()).filter(Boolean)
  : null;

const getDB = () => execSync("docker ps --format '{{.Names}}' | grep '^db-k33g' | grep -v worker | head -1", { encoding: "utf8" }).trim();
let DB = getDB();
const psql = (sql) => execSync(`docker exec -i ${DB} psql -U xlmarket -d xlmarket -q -v ON_ERROR_STOP=1 -f -`, { input: sql, encoding: "utf8", maxBuffer: 1 << 30 });
const psqlAt = (sql) => execSync(`docker exec -i ${DB} psql -U xlmarket -d xlmarket -At -f -`, { input: sql, encoding: "utf8", maxBuffer: 1 << 30 });

// Kandidaadid: specs.materjal sisaldab 'nerts' VÕI 'stainless' (katab nerts*/neostainless/
// inglise stainless steel/pasupüütu). JS-transform otsustab lõpliku muudatuse.
function readCandidates() {
  // Delta-režiim (--skus): piira selle öö SKU-loendiga (dollar-quote kaitstud array-literal).
  let deltaFilter = "";
  if (DELTA_SKUS) {
    if (!DELTA_SKUS.length) return [];
    const arr = DELTA_SKUS.map(s => `$S$${String(s).replace(/\$S\$/g, "")}$S$`).join(",");
    deltaFilter = `  AND p.metadata->>'vevor_sku' IN (${arr})\n`;
  }
  const raw = psqlAt(`
SELECT jsonb_build_object('id',p.id,'sku',p.metadata->>'vevor_sku','m',p.metadata->'specs'->>'materjal')::text
FROM product p
WHERE p.deleted_at IS NULL
${deltaFilter}  AND p.metadata->'specs'->>'materjal' ~* '(nerts|stainless)';`);
  const rows = [];
  for (const line of raw.trim().split("\n")) { if (line && line.startsWith("{")) { try { rows.push(JSON.parse(line)); } catch { /* */ } } }
  return rows;
}

function countGarble() {
  // Delta-režiimis skopeeri loend selle öö SKU-loendiga (muidu loeb vana korpuse jääki, mis pole selle hooki asi).
  let deltaFilter = "";
  if (DELTA_SKUS && DELTA_SKUS.length) {
    const arr = DELTA_SKUS.map(s => `$S$${String(s).replace(/\$S\$/g, "")}$S$`).join(",");
    deltaFilter = ` AND metadata->>'vevor_sku' IN (${arr})`;
  } else if (DELTA_SKUS) {
    return 0;
  }
  const n = psqlAt(`SELECT count(*) FROM product WHERE deleted_at IS NULL${deltaFilter} AND metadata->'specs'->>'materjal' ~* '(\\mnerts|neostainless|stainless steel)';`).trim();
  return parseInt(n, 10) || 0;
}

function writeMaterjal(updates) {
  if (!updates.length) return;
  const CH = 300;
  for (let i = 0; i < updates.length; i += CH) {
    const chunk = updates.slice(i, i + CH);
    const sql = ["BEGIN;"];
    for (const u of chunk) {
      const val = String(u.val).replace(/\$S\$/g, ""); // dollar-quote kaitse
      sql.push(`UPDATE product SET metadata=jsonb_set(metadata,'{specs,materjal}',to_jsonb($S$${val}$S$::text)),updated_at=now() WHERE id=$S$${u.id}$S$;`);
    }
    sql.push("COMMIT;");
    psql(sql.join("\n"));
  }
}

(() => {
  console.log(`Stainless-backfill ${TS}${DRY ? " [DRY]" : " [EXECUTE]"}${DELTA_SKUS ? ` [DELTA ${DELTA_SKUS.length} SKU]` : " [KOGU KORPUS]"} | DB=${DB}`);
  const rows = readCandidates();
  console.log(`Kandidaate (materjal ~ nerts|stainless): ${rows.length}`);

  const changes = [];
  for (const r of rows) {
    const out = fixStainlessMaterial(r.m);
    if (out !== r.m) changes.push({ id: r.id, sku: r.sku, old: r.m, val: out, residual: isStainlessGarble(out) });
  }
  console.log(`Muudetavaid: ${changes.length}`);
  console.log(`\n--- näited (kuni 30) ---`);
  for (const c of changes.slice(0, 30)) console.log(`  ${c.sku}: "${c.old}" → "${c.val}"${c.residual ? "  ⚠️ JÄÄK-GARBLE" : ""}`);
  const residuals = changes.filter(c => c.residual);
  if (residuals.length) console.log(`\n⚠️ ${residuals.length} jääk-garble PÄRAST transformi — kontrolli transform-reeglid!`);

  if (DRY) { console.log(`\n[DRY] valmis. Garble-loend praegu: ${countGarble()}. EXECUTE: --execute`); process.exit(0); }
  if (!changes.length) { console.log("Midagi muuta pole."); process.exit(0); }

  const lock = acquireStackLock({ holder: "stainless-backfill", waitMs: 60000 });
  if (!lock) { console.error("stack-lukk hõivatud (deploy käib?) — katkesta."); process.exit(1); }

  const before = countGarble();
  // undo-snapshot
  psql(`CREATE TABLE IF NOT EXISTS xl_stainless_undo(product_id text, old_materjal text, batch text, created_at timestamptz DEFAULT now());`);
  for (let i = 0; i < changes.length; i += 300) {
    const chunk = changes.slice(i, i + 300);
    const sql = ["BEGIN;"];
    for (const c of chunk) { const old = String(c.old).replace(/\$S\$/g, ""); sql.push(`INSERT INTO xl_stainless_undo(product_id,old_materjal,batch) VALUES ($S$${c.id}$S$,$S$${old}$S$,$S$${BATCH}$S$);`); }
    sql.push("COMMIT;"); psql(sql.join("\n"));
  }
  console.log(`Undo-snapshot: ${changes.length} rida → xl_stainless_undo (batch ${BATCH})`);

  writeMaterjal(changes);
  console.log(`Kirjutatud: ${changes.length}`);

  // RE-SKÄNN
  DB = getDB();
  const after = countGarble();
  console.log(`\n>>> garble-loend: ${before} → ${after}  (siht 0)`);
  fs.writeFileSync(`/tmp/claude-0/stainless-result-${TS}.json`, JSON.stringify({ candidates: rows.length, changed: changes.length, garbleBefore: before, garbleAfter: after, residuals: residuals.length }, null, 1));
  console.log(after === 0 ? `✅ VALMIS — garble 0` : `⚠️ VALMIS aga garble ${after} alles (vaata jääk)`);
  process.exit(0);
})();
