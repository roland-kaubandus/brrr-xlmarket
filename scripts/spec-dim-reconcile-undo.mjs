// UNDO spec-dim-reconcile backfill'ile: taastab metadata.specs ledger.prev järgi.
// Käsk: node scripts/spec-dim-reconcile-undo.mjs <batch_id> [--execute]
import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { acquireStackLock } from "./lib/stack-lock.mjs";

const __dir = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(__dir, "..");
const BATCH_ID = process.argv[2];
const EXECUTE = process.argv.includes("--execute");
if (!BATCH_ID || BATCH_ID.startsWith("--")) { console.error("Kasutus: node scripts/spec-dim-reconcile-undo.mjs <batch_id> [--execute]"); process.exit(1); }
const ledgerPath = path.join(REPO, "reports", "spec-dim-batches", `${BATCH_ID}.json`);
if (!fs.existsSync(ledgerPath)) { console.error(`🔴 ledger puudub: ${ledgerPath}`); process.exit(2); }
const ledger = JSON.parse(fs.readFileSync(ledgerPath, "utf8"));
const prev = ledger.prev || {};
const ids = Object.keys(ledger.done || {});
console.log(`UNDO batch=${BATCH_ID} · taastatavaid ${ids.length}${EXECUTE ? "" : " [DRY]"}`);
if (!ids.length) { console.log("✓ midagi taastada"); process.exit(0); }

const resolveDB = () => execSync("docker ps --format '{{.Names}}' | grep -E '^db-k33g' | head -1", { encoding: "utf8" }).trim();
let DB = resolveDB();
const sq = (s) => `'${String(s ?? "").replace(/'/g, "''")}'`;

const stmts = [];
for (const id of ids) {
  const p = prev[id];
  if (p == null) {
    // specs puudus enne → eemalda specs võti
    stmts.push(`UPDATE product SET metadata = (metadata - 'specs'), updated_at = NOW() WHERE id = ${sq(id)};`);
  } else {
    const j = JSON.stringify(p).replace(/\$/g, "");
    stmts.push(`UPDATE product SET metadata = jsonb_set(COALESCE(metadata,'{}'::jsonb),'{specs}',${sq(j)}::jsonb,true), updated_at = NOW() WHERE id = ${sq(id)};`);
  }
}
if (!EXECUTE) { console.log(`DRY — ${stmts.length} UPDATE valmis. Lisa --execute taastamiseks.`); process.exit(0); }

const release = acquireStackLock({ holder: "spec-dim-reconcile-undo", waitMs: 120_000 });
try {
  execSync(`docker exec -i ${DB} psql -U xlmarket -d xlmarket -v ON_ERROR_STOP=1 --single-transaction`, { input: stmts.join("\n"), encoding: "utf8", stdio: ["pipe", "inherit", "inherit"] });
  console.log(`✅ UNDO valmis: ${stmts.length} toodet taastatud. Meili reindeks + smoke soovitatav.`);
} finally { release(); }
