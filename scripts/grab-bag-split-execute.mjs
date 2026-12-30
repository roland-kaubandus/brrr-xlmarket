#!/usr/bin/env node
/**
 * grab-bag-split-execute.mjs — grab-bag L3 split runner (TAASKASUTATAV).
 *
 * MOVE-semantika (EI attach): tooted LIIGUTATAKSE allikast sihtmärki
 * (UPDATE product_category_product SET product_category_id=<dest> WHERE ... AND =<source>),
 * MITTE dubleerita (väldib topelt-kodu). Toetab:
 *   - op "new_l3":       loob uue L3 (create-l3.mjs) + EN/SEO + pilt + MOVE tooted sinna
 *   - op "resurrect_l3": taaselustab soft-deleted L3 (deleted_at=NULL + meta) + EN/SEO + pilt + MOVE
 *   - op "rename":       nimetab olemas-L3 ümber (name + EN + SEO regen jäägile); handle EI muutu (vaikimisi)
 *
 * KAKS reziimi:
 *   --dry      : ainult LUGEMINE. Valideerib PID-d allikas, genereerib SEO (Fable, cost-capped),
 *                küsib DB-st täis-jäägi iga ümbernime jaoks, kirjutab resolvitud plaani JSON-i,
 *                prindib ET+EN SEO-näidised + jäägi-nimekirjad. EI kirjuta DB-sse.
 *   --execute  : loeb RESOLVITUD plaani (SEO determinism — EI regen), teeb DB-kirjutused väravatega,
 *                4-sammu deploy, smoke, undo-sidecar, Telegram.
 *
 * HARD RULE #15: iga jooks --cost-cap <usd> (vaikimisi 10). Fable-kulu loetakse jooksvalt, cap ületus → abort.
 * HARD RULE #9:  create-l3.mjs võtab OMA stack-luku subprotsessina → runner EI hoia luku ajal, kui shellib create-l3;
 *                otse-kirjutused (resurrect/rename/MOVE/SEO) käivad withStackLock all PÄRAST create-l3 kutseid.
 */
import fs from "fs";
import { execSync } from "child_process";
import { fileURLToPath } from "url";
import path from "path";
import {
  deriveHandle, slugId, genAssetsGated, seoClaimGate, completenessCheck, IMG_BRIGHT_MIN, brightCheckScript,
} from "./lib/l3-gates.mjs";
import { callMessages } from "./lib/llm-client.mjs";
import { withStackLock } from "./lib/stack-lock.mjs";

const REPO = "/opt/xlmarket-github";
const TASKS_REPORTS = "/opt/eumotors-tasks/reports";
const FABLE = "claude-fable-5";
const API_KEY = process.env.ANTHROPIC_API_KEY;

const args = process.argv.slice(2);
const DRY = !args.includes("--execute");
const EXECUTE = args.includes("--execute");
const planIdx = args.indexOf("--plan");
const PLAN_PATH = planIdx >= 0 ? args[planIdx + 1] : `${REPO}/reports/grabbag-split-plan.json`;
const capIdx = args.indexOf("--cost-cap");
const COST_CAP = capIdx >= 0 ? parseFloat(args[capIdx + 1]) : 10;
const skipDeploy = args.includes("--no-deploy");

if (!API_KEY && DRY) { console.error("❌ ANTHROPIC_API_KEY puudub (vaja SEO-generaatoriks). set -a; . /opt/eumotors-tasks/.env; set +a"); process.exit(1); }

// ---- kulu-jälgija (Fable $10/M in, $50/M out) ----
let costUsd = 0, fableCalls = 0;
function addCost(usage) {
  if (!usage) return;
  const inTok = usage.input_tokens || 0, outTok = usage.output_tokens || 0;
  costUsd += (inTok / 1e6) * 10 + (outTok / 1e6) * 50;
  fableCalls++;
  if (costUsd > COST_CAP) { throw new Error(`COST-CAP ületatud: $${costUsd.toFixed(3)} > $${COST_CAP} (${fableCalls} Fable-kutset)`); }
}
async function fableRaw(system, user) {
  const { json: j } = await callMessages({ apiKey: API_KEY, task: "classify", body: { model: FABLE, max_tokens: 8000, system, messages: [{ role: "user", content: user }] }, ctx: "grabbag-split:fable" });
  addCost(j.usage);
  const raw = (j.content || []).find(c => c.type === "text")?.text || "";
  const m = raw.match(/\{[\s\S]*\}/);
  if (!m) throw new Error("Fable ei tagastanud JSON-i");
  return JSON.parse(m[0]);
}

// ---- DB-abi ----
function discoverDb() {
  const name = execSync(`docker ps --format '{{.Names}}' | grep -E '^db-k33g' | grep -v worker | head -1`, { encoding: "utf8" }).trim();
  if (!name) throw new Error("db-k33g konteinerit ei leitud");
  return name;
}
const DB = discoverDb();
function dbQuery(sql) {
  // eraldaja = literaalne TAB (JS \t) — /bin/sh (dash) EI toeta $'\t' ANSI-C quoting'ut
  const out = execSync(`docker exec -i ${DB} psql -U xlmarket -d xlmarket -tA -F '\t'`, { input: sql, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  return out.split("\n").filter(Boolean).map(l => l.split("\t"));
}
function dbExec(sql) {
  // üks transaktsioon, ON_ERROR_STOP
  return execSync(`docker exec -i ${DB} psql -U xlmarket -d xlmarket -v ON_ERROR_STOP=1 --single-transaction`, { input: sql, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
}
const Q = (s) => "'" + String(s).replace(/'/g, "''") + "'";            // SQL string literal
const arr = (ids) => "'{" + ids.map(x => String(x).replace(/[^A-Za-z0-9_]/g, "")).join(",") + "}'::text[]";

// ---- NODES (completenessCheck jaoks) + existingHandles ----
const TREE_PATH = `${REPO}/storefront/lib/category-tree.generated.json`;
const NODES = JSON.parse(fs.readFileSync(TREE_PATH, "utf8")).nodes;
const existingHandles = new Set(dbQuery(`SELECT handle FROM product_category WHERE handle IS NOT NULL;`).map(r => r[0]));

const plan = JSON.parse(fs.readFileSync(PLAN_PATH, "utf8"));
const BATCH = plan.batch_id;
const ops = plan.operations;

function nodeNameByHandle(h) { return NODES[h]?.name_et || h; }
function titlesFor(ids, lim = 6) {
  if (!ids?.length) return [];
  return dbQuery(`SELECT title FROM product WHERE id = ANY(${arr(ids)}) LIMIT ${lim};`).map(r => r[0]);
}
// L2 pcat id handle järgi
function l2IdByHandle(h) {
  const r = dbQuery(`SELECT id FROM product_category WHERE handle=${Q(h)} AND deleted_at IS NULL LIMIT 1;`);
  if (!r.length) throw new Error(`L2 handle ei leitud: ${h}`);
  return r[0][0];
}
// L3 node_id (taxonomy_node_meta) handle järgi — vajame EN/SEO INSERT jaoks (node_id = product_category.id)
function catMeta(l3id) {
  const r = dbQuery(`SELECT pc.id, pc.handle, pc.name, pc.deleted_at, pc.mpath FROM product_category pc WHERE pc.id=${Q(l3id)} LIMIT 1;`);
  return r.length ? { id: r[0][0], handle: r[0][1], name: r[0][2], deleted_at: r[0][3] || null, mpath: r[0][4] } : null;
}

// ---------------------------------------------------------------------------
// DRY: valideeri + genereeri SEO + jääk + resolvitud plaan
// ---------------------------------------------------------------------------
async function runDry() {
  console.log(`\n=== GRAB-BAG SPLIT DRY (batch ${BATCH}, cost-cap $${COST_CAP}) ===\n`);
  const resolved = { batch_id: BATCH, generated_at: new Date().toISOString(), note: plan.note, operations: [] };
  const problems = [];

  for (const op of ops) {
    const r = { ...op };

    if (op.op === "new_l3" || op.op === "resurrect_l3") {
      const srcMeta = catMeta(op.source_l3);
      if (!srcMeta) { problems.push(`${op.ref}: allikas-L3 ${op.source_l3} puudub`); }
      // PID-de valideerimine: kas kõik on PRAEGU allikas-L3-s?
      const inSrc = new Set(dbQuery(`SELECT product_id FROM product_category_product WHERE product_category_id=${Q(op.source_l3)} AND product_id = ANY(${arr(op.product_ids)});`).map(x => x[0]));
      const missing = op.product_ids.filter(p => !inSrc.has(p));
      if (missing.length) problems.push(`${op.ref}: ${missing.length}/${op.product_ids.length} PID EI ole allikas-L3-s ${op.source_l3}: ${missing.slice(0, 5).join(", ")}${missing.length > 5 ? "…" : ""}`);
      r.n = op.product_ids.length - missing.length;
      r.missing_pids = missing;

      // sihtmärgi name_et + parentL2 handle
      const nameEt = op.op === "resurrect_l3" ? op.target_name_et : op.name_et;
      const parentL2 = op.parent_l2_handle;

      // handle
      if (op.op === "resurrect_l3") {
        const tgt = catMeta(op.target_l3);
        if (!tgt) problems.push(`${op.ref}: taaselustatav L3 ${op.target_l3} puudub DB-s`);
        else if (!tgt.deleted_at) problems.push(`${op.ref}: ${op.target_l3} EI ole soft-deleted (deleted_at=NULL) — taaselustus eeldab deleted`);
        r.handle = tgt?.handle;
        r.target_node_id = op.target_l3;
        r.handleCollisionResolved = true; // taaskasutab oma vana handle'i
      } else {
        const d = deriveHandle(parentL2, nameEt, existingHandles);
        r.handle = d.handle;
        r.handleCollisionResolved = !d.collision;
        r.new_node_id = slugId(nameEt);
        r.parent_l2_id = l2IdByHandle(parentL2);
        if (d.collision) problems.push(`${op.ref}: handle-kollisioon ${d.handle}`);
        existingHandles.add(d.handle); // väldi kollisiooni samas jooksus
      }
      r.parentL2 = parentL2;
      r.name_et = nameEt;

      // SEO (Fable, cost-capped)
      const titles = titlesFor(op.product_ids, 6);
      process.stdout.write(`${op.ref} «${nameEt}» SEO-gen…`);
      const assets = await genAssetsGated(fableRaw, nameEt, nodeNameByHandle(parentL2), titles);
      process.stdout.write(assets._seoGate?.pass ? ` ✓ (SEO ${assets._seoGate.attempts}×, $${costUsd.toFixed(3)})\n` : ` ⚠ SEO-värav kukkus\n`);
      if (!assets._seoGate?.pass) problems.push(`${op.ref}: SEO-värav kukkus: ${(assets._seoGate?.offenders || []).join("; ")}`);
      r.assets = assets;

      // completenessCheck (ilma pildi-reaalsuseta — pilt ehitatakse execute'is; siin n>=1 piisab)
      const cc = completenessCheck({ handle: r.handle, handleCollisionResolved: r.handleCollisionResolved, name_et: nameEt, assets, parentL2, n: r.n }, { NODES, existingHandles });
      r.completeness = { pass: cc.pass, fails: cc.fails.map(f => f.n) };
      if (!cc.pass) problems.push(`${op.ref}: täielikkus-värav FAIL: ${cc.fails.map(f => f.n).join(", ")}`);

    } else if (op.op === "rename") {
      const l3 = catMeta(op.l3);
      if (!l3) { problems.push(`${op.ref}: ümbernimetatav L3 ${op.l3} puudub`); resolved.operations.push(r); continue; }
      r.old_name = l3.name;
      r.handle = l3.handle;
      // handle-muutus (slug=nimi parandus): valideeri vana vastab DB-le + uus vaba
      if (op.handle_change) {
        if (l3.handle !== op.old_handle) problems.push(`${op.ref}: old_handle plaanis (${op.old_handle}) != DB handle (${l3.handle})`);
        const clash = dbQuery(`SELECT id FROM product_category WHERE handle=${Q(op.new_handle)} AND id<>${Q(op.l3)} LIMIT 1;`);
        if (clash.length) problems.push(`${op.ref}: uus handle ${op.new_handle} juba kasutusel (id ${clash[0][0]})`);
        const rdir = dbQuery(`SELECT to_slug FROM slug_redirect WHERE from_slug=${Q(op.new_handle)} LIMIT 1;`);
        if (rdir.length) problems.push(`${op.ref}: uus handle ${op.new_handle} on slug_redirect from_slug (suunab → ${rdir[0][0]})`);
        r.old_handle = l3.handle;
        r.new_handle = op.new_handle;
        r.handle = op.new_handle;
      }
      // leia vastav new_l3 op (sama l3 = source_l3), et arvutada MOVE-järgne jääk
      const movedOp = ops.find(o => (o.op === "new_l3" || o.op === "resurrect_l3") && o.source_l3 === op.l3);
      const movedIds = movedOp ? movedOp.product_ids : [];
      const remainder = dbQuery(`SELECT p.id, p.title FROM product p JOIN product_category_product pcp ON pcp.product_id=p.id WHERE pcp.product_category_id=${Q(op.l3)}${movedIds.length ? ` AND p.id <> ALL(${arr(movedIds)})` : ""} ORDER BY p.title;`);
      r.remainder_count = remainder.length;
      r.remainder_titles = remainder.map(x => x[1]);
      // SEO regen jäägi põhjal (kajastab kitsamat nime)
      const titles = r.remainder_titles.slice(0, 6);
      // vanem-L2 nimi mpath-ist (eelviimane segment)
      const segs = (l3.mpath || "").split(".");
      const parentL2Id = segs.length >= 2 ? segs[segs.length - 2] : null;
      const parentName = parentL2Id ? (catMeta(parentL2Id)?.name || "Kategooria") : "Kategooria";
      process.stdout.write(`${op.ref} ümbernimi «${l3.name}»→«${op.name_et}» SEO-gen…`);
      const assets = await genAssetsGated(fableRaw, op.name_et, parentName, titles);
      process.stdout.write(assets._seoGate?.pass ? ` ✓ ($${costUsd.toFixed(3)})\n` : ` ⚠ SEO-värav kukkus\n`);
      if (!assets._seoGate?.pass) problems.push(`${op.ref}: SEO-värav kukkus`);
      r.assets = assets;
    }
    resolved.operations.push(r);
  }

  const RESOLVED_PATH = PLAN_PATH.replace(/\.json$/, ".resolved.json");
  fs.writeFileSync(RESOLVED_PATH, JSON.stringify(resolved, null, 2));

  // ---- Tarmo-ülevaade ----
  console.log(`\n════════ DRY ÜLEVAADE (batch ${BATCH}) ════════`);
  for (const r of resolved.operations) {
    if (r.op === "new_l3" || r.op === "resurrect_l3") {
      console.log(`\n${r.ref} ${r.op === "resurrect_l3" ? "TAASELUSTUS" : "UUS L3"}: «${r.name_et}» (${r.assets?.name_en})  handle=${r.handle}  tooteid=${r.n}`);
      console.log(`   allikas: ${r.source_l3} (${nodeNameByHandle(catMeta(r.source_l3)?.handle)})`);
      console.log(`   SEO ET kirj.: ${r.assets?.description_et}`);
      console.log(`   SEO EN kirj.: ${r.assets?.description_en}`);
      console.log(`   tagline ET/EN: «${r.assets?.tagline_et}» / «${r.assets?.tagline_en}»`);
      console.log(`   täielikkus: ${r.completeness?.pass ? "PASS" : "FAIL (" + r.completeness?.fails.join(", ") + ")"}${r.missing_pids?.length ? `  ⚠ PUUDUB ${r.missing_pids.length} PID` : ""}`);
    } else if (r.op === "rename") {
      const hc = r.handle_change ? `handle ${r.old_handle} → ${r.new_handle} (301 slug_redirect)` : `handle=${r.handle} (muutumatu)`;
      console.log(`\n${r.ref} ÜMBERNIMI: «${r.old_name}» → «${r.name_et}» (${r.assets?.name_en})  ${hc}`);
      console.log(`   JÄÄK pärast MOVE: ${r.remainder_count} toodet`);
      r.remainder_titles.forEach(t => console.log(`     • ${t}`));
      console.log(`   SEO ET: ${r.assets?.description_et}`);
    }
  }
  console.log(`\n──────── Fable-kulu: $${costUsd.toFixed(4)} (${fableCalls} kutset, cap $${COST_CAP}) ────────`);
  if (problems.length) { console.log(`\n⚠ PROBLEEMID (${problems.length}):`); problems.forEach(p => console.log(`   ✗ ${p}`)); }
  else console.log(`\n✅ 0 probleemi — resolvitud plaan: ${RESOLVED_PATH}`);
  console.log(`\nResolvitud plaan kirjutatud: ${RESOLVED_PATH}`);
  console.log(`PEATUN — EI kirjutanud DB-sse. Execute: node scripts/grab-bag-split-execute.mjs --execute --cost-cap ${COST_CAP}`);
}

// ---------------------------------------------------------------------------
// EXECUTE (ehitatud, kuid käivitub alles pärast Tarmo DRY-kinnitust)
// ---------------------------------------------------------------------------
async function runExecute() {
  const RESOLVED_PATH = PLAN_PATH.replace(/\.json$/, ".resolved.json");
  if (!fs.existsSync(RESOLVED_PATH)) { console.error(`❌ Resolvitud plaan puudub: ${RESOLVED_PATH}. Jooksuta --dry esmalt.`); process.exit(1); }
  const R = JSON.parse(fs.readFileSync(RESOLVED_PATH, "utf8"));
  const newOps = R.operations.filter(o => o.op === "new_l3");
  const resurrectOps = R.operations.filter(o => o.op === "resurrect_l3");
  const renameOps = R.operations.filter(o => o.op === "rename");

  // re-valideeri PID-d allikas (seis võib olla muutunud)
  for (const op of [...newOps, ...resurrectOps]) {
    const inSrc = new Set(dbQuery(`SELECT product_id FROM product_category_product WHERE product_category_id=${Q(op.source_l3)} AND product_id = ANY(${arr(op.product_ids)});`).map(x => x[0]));
    const missing = op.product_ids.filter(p => !inSrc.has(p));
    if (missing.length) { console.error(`❌ ${op.ref}: ${missing.length} PID enam allikas puudu — abort`); process.exit(1); }
  }

  // ---- FAAS A: create-l3.mjs uutele (võtab OMA luku; runner EI hoia luku) ----
  const createDefs = newOps.map(op => ({ id: op.new_node_id, name: op.name_et, handle: op.handle, parent_id: op.parent_l2_id }));
  if (createDefs.length) {
    const defsPath = `/tmp/claude-0/grabbag-create-defs-${BATCH}.json`;
    fs.writeFileSync(defsPath, JSON.stringify(createDefs, null, 2));
    console.log(`FAAS A: create-l3.mjs ${createDefs.length} uut L3…`);
    execSync(`cd ${REPO} && node scripts/create-l3.mjs --defs ${defsPath} --execute`, { stdio: "inherit" });
  }

  // ---- FAAS B: otse-kirjutused ÜHE stack-luku all (resurrect + EN/SEO + rename + MOVE + publish + log) ----
  await withStackLock({ holder: "grabbag-split", waitMs: 60000 }, async () => {
    let sql = "";  // dbExec kasutab --single-transaction → EI lisa oma BEGIN/COMMIT (muidu topelt-tx warning + varajane commit)
    // resurrect ('source' CHECK lubab ainult ssot|legacy|manual; batch-jälg käib source_batch (SEO) + undo-sidecari kaudu)
    for (const op of resurrectOps) {
      sql += `UPDATE product_category SET deleted_at=NULL, is_active=true, is_internal=false, updated_at=NOW() WHERE id=${Q(op.target_node_id)};\n`;
      sql += `INSERT INTO taxonomy_node_meta (node_id, level, status, source, show_in_mega_menu, product_count_cached) VALUES (${Q(op.target_node_id)}, 3, 'active', 'manual', true, 0) ON CONFLICT (node_id) DO UPDATE SET status='active', show_in_mega_menu=true, updated_at=NOW();\n`;
    }
    // rename (name)
    for (const op of renameOps) {
      sql += `UPDATE product_category SET name=${Q(op.name_et)}, updated_at=NOW() WHERE id=${Q(op.l3)};\n`;
      // ET nimi taxonomy_node_translation'is samuti
      sql += `INSERT INTO taxonomy_node_translation (node_id, locale, name) VALUES (${Q(op.l3)}, 'et', ${Q(op.name_et)}) ON CONFLICT (node_id, locale) DO UPDATE SET name=EXCLUDED.name, updated_at=NOW();\n`;
      // handle-muutus (slug=nimi parandus) + 301 vanalt handle'ilt
      if (op.handle_change) {
        sql += `UPDATE product_category SET handle=${Q(op.new_handle)}, updated_at=NOW() WHERE id=${Q(op.l3)};\n`;
        sql += `DELETE FROM slug_redirect WHERE from_slug=${Q(op.new_handle)};\n`; // uus handle ei tohi ise suunata
        sql += `INSERT INTO slug_redirect (from_slug, to_slug, reason) VALUES (${Q(op.old_handle)}, ${Q(op.new_handle)}, 'rename') ON CONFLICT (from_slug) DO UPDATE SET to_slug=EXCLUDED.to_slug, reason='rename', created_at=NOW();\n`;
      }
    }
    // EN + SEO kõigile (uued + resurrect + rename)
    const seoTargets = [
      ...newOps.map(o => ({ nid: o.new_node_id, a: o.assets })),
      ...resurrectOps.map(o => ({ nid: o.target_node_id, a: o.assets })),
      ...renameOps.map(o => ({ nid: o.l3, a: o.assets })),
    ];
    for (const t of seoTargets) {
      const a = t.a;
      if (!seoClaimGate(a).pass) throw new Error(`SEO-värav FAIL node ${t.nid} — abort (determinism rikub)`);
      sql += `INSERT INTO taxonomy_node_translation (node_id, locale, name) VALUES (${Q(t.nid)}, 'en', ${Q(a.name_en)}) ON CONFLICT (node_id, locale) DO UPDATE SET name=EXCLUDED.name, updated_at=NOW();\n`;
      sql += `INSERT INTO taxonomy_node_seo (node_id, description_et, description_en, tagline_et, tagline_en, source_batch, seo_gate_pass) VALUES (${Q(t.nid)}, ${Q(a.description_et)}, ${Q(a.description_en)}, ${Q(a.tagline_et)}, ${Q(a.tagline_en)}, ${Q(BATCH)}, true) ON CONFLICT (node_id) DO UPDATE SET description_et=EXCLUDED.description_et, description_en=EXCLUDED.description_en, tagline_et=EXCLUDED.tagline_et, tagline_en=EXCLUDED.tagline_en, source_batch=EXCLUDED.source_batch, seo_gate_pass=true, updated_at=NOW();\n`;
    }
    // MOVE tooted (uued + resurrect) — MOVE mitte attach
    const undoMoves = [];
    for (const op of [...newOps, ...resurrectOps]) {
      const dest = op.op === "new_l3" ? op.new_node_id : op.target_node_id;
      sql += `UPDATE product_category_product SET product_category_id=${Q(dest)} WHERE product_id = ANY(${arr(op.product_ids)}) AND product_category_id=${Q(op.source_l3)};\n`;
      op.product_ids.forEach(pid => undoMoves.push({ pid, fromId: op.source_l3, toId: dest }));
      // publish kui draft (nähtavus)
      sql += `UPDATE product SET status='published' WHERE id = ANY(${arr(op.product_ids)}) AND status='draft';\n`;
    }
    dbExec(sql);  // --single-transaction wrapib kõik ühte tx-i (atomaarne, ON_ERROR_STOP)
    console.log("FAAS B: DB-kirjutused OK (resurrect + EN/SEO + rename + MOVE + publish).");

    // undo-sidecarid
    fs.mkdirSync(`${REPO}/reports/backups`, { recursive: true });
    fs.writeFileSync(`${REPO}/reports/etapp2-undo-${BATCH}.json`, JSON.stringify({
      batch_id: BATCH,
      new_l3: newOps.map(o => ({ id: o.new_node_id })),
      resurrect_l3: resurrectOps.map(o => ({ id: o.target_node_id })),
      rename: renameOps.map(o => ({ id: o.l3, prev_name: o.old_name, handle_change: !!o.handle_change, old_handle: o.old_handle || null, new_handle: o.new_handle || null })),
      product_ids: [...newOps, ...resurrectOps].flatMap(o => o.product_ids),
    }, null, 2));
    fs.writeFileSync(`${REPO}/reports/backups/etapp1-undo-${BATCH}.json`, JSON.stringify({
      batch_id: BATCH, products: undoMoves.length, moves: undoMoves,
    }, null, 2));
  });

  // ---- FAAS C: SSoT tree regen (DB-driven; genyM värskendab dumbid DB-st ise) ----
  const STORE = execSync(`docker ps --format '{{.Names}}' | grep -E '^storefront-k33g' | head -1`, { encoding: "utf8" }).trim();
  const MED = execSync(`docker ps --format '{{.Names}}' | grep -E '^medusa-k33g' | grep -v worker | head -1`, { encoding: "utf8" }).trim();
  console.log("FAAS C: SSoT tree regen (genyM + gen-category-tree)…");
  // genyM kirjutab /opt/eumotors-tasks/v4-staging/taxonomy-music.yaml → cp kanooniliseks SSoT-iks
  // (sama muster kui classifier-undo / classify-etapp2-create / l3-create-engine); gen-category-tree loeb backend/src/data/taxonomy.yaml.
  // ⚠️ genyM EI genereeri käsitsi-hooldatavat SEISUND-mains (Outlet) blokki → cp pühiks selle.
  //    Säilita PÜSIVALT: ekstrakti blokk olemasolevast taxonomy.yaml-ist ENNE cp, lisa PÄRAST tagasi
  //    (ise-tervenev — säilitab mis iganes git HEAD-is on; EI käsitsi-sammu).
  const TAXO = `${REPO}/backend/src/data/taxonomy.yaml`;
  const SEISUND_MARKER = "# ── SEISUND-mains";
  let seisundBlock = "";
  {
    const cur = fs.readFileSync(TAXO, "utf8");
    const idx = cur.indexOf(SEISUND_MARKER);
    if (idx >= 0) seisundBlock = cur.slice(idx).replace(/\s+$/, "") + "\n";
  }
  execSync(`cd ${REPO} && node scripts/genyM.mjs && cp /opt/eumotors-tasks/v4-staging/taxonomy-music.yaml ${TAXO}`, { stdio: "inherit" });
  if (seisundBlock) {
    const afterCp = fs.readFileSync(TAXO, "utf8");
    if (!afterCp.includes(SEISUND_MARKER)) {
      fs.appendFileSync(TAXO, (afterCp.endsWith("\n") ? "" : "\n") + "\n" + seisundBlock);
      console.log("  ✅ SEISUND-mains (Outlet) blokk taastatud taxonomy.yaml-i (cp oleks selle pühkinud)");
    }
  } else {
    console.warn("  ⚠️ SEISUND-mains blokki EI leitud olemasolevast taxonomy.yaml-ist — outlet-labelid võivad tühjaks jääda!");
  }
  execSync(`cd ${REPO} && node scripts/gen-category-tree.mjs`, { stdio: "inherit" });
  // Smoke-valve: outlet-labels.generated.json EI tohi olla tühi + seisundid alles
  {
    const olPath = `${REPO}/storefront/lib/outlet-labels.generated.json`;
    const ol = JSON.parse(fs.readFileSync(olPath, "utf8"));
    const nMains = Object.keys(ol.mains || {}).length;
    const nLabels = Object.keys(ol.labels || {}).length;
    if (nMains < 1 || nLabels < 1) {
      throw new Error(`SMOKE-VALVE FAIL: outlet-labels.generated.json tühi/puudulik (mains=${nMains}, labels=${nLabels}) — SEISUND-blokk kadus FAAS C-s`);
    }
    console.log(`  ✅ smoke-valve: outlet-labels OK (${nMains} seisund-main, ${nLabels} alam-silti)`);
  }

  // ---- FAAS D: Meili reindeks — ENNE pildi-ehitust (build-cat-thumbs on Meili-driven;
  //      uute/muudetud category_handles pidid olema Meilis, muidu 0 hit → ikoon-fallback) ----
  console.log(`FAAS D: Meili reindeks (${MED})…`);
  execSync(`docker exec -i ${MED} sh -lc 'cd /app && node scripts/index-meilisearch.mjs'`, { stdio: "inherit" });

  // ---- FAAS E: pildid (storefront-konteineris, Meili-driven) → KOPEERI repo public/cat-thumbs/-i ----
  //      public/cat-thumbs/ on git-tracked → Coolify rebuild küpsetab webp-id image'isse (muidu kaovad redeploy'l).
  const imgHandles = [...newOps.map(o => o.handle), ...resurrectOps.map(o => o.handle), ...renameOps.filter(o => o.handle_change).map(o => o.new_handle)];
  if (imgHandles.length) {
    const CDIR = `/tmp/cat-thumbs-${BATCH}`;  // värske konteineri-kaust → kõik --only handle'id ehitatakse (idempotent skip väldiks olemasolevaid)
    console.log(`FAAS E: pildid ${imgHandles.length} L3 (${STORE}) → ${CDIR}…`);
    execSync(`docker cp ${REPO}/storefront/lib/category-tree.generated.json ${STORE}:/tmp/tree-${BATCH}.json`);
    execSync(`docker exec -i ${STORE} sh -lc 'mkdir -p ${CDIR} && cd /app && node scripts/build-cat-thumbs-l3.mjs --tree /tmp/tree-${BATCH}.json --out ${CDIR} --only ${imgHandles.join(",")}'`, { stdio: "inherit" });
    // heledus-värav ehitatud failide peal (CDIR, mitte /app/public — need on värsked)
    const script = brightCheckScript(imgHandles, CDIR);
    const bres = execSync(`docker exec -i ${STORE} node -e ${JSON.stringify(script)}`, { encoding: "utf8" });
    const bj = JSON.parse(bres.trim().split("\n").pop());
    const dark = bj.filter(x => x.missing || x.luma < IMG_BRIGHT_MIN);
    if (dark.length) console.log(`⚠ heledus-värav HOIATUS: ${dark.map(d => d.h + (d.missing ? "(puudu)" : ":" + d.luma)).join(", ")} (min ${IMG_BRIGHT_MIN})`);
    else console.log(`✅ heledus-värav OK (kõik ≥${IMG_BRIGHT_MIN})`);
    // kopeeri ehitatud webp-id repo public/cat-thumbs/-i (git-commit → image'isse järgmisel buildil)
    execSync(`docker cp ${STORE}:${CDIR}/. ${REPO}/storefront/public/cat-thumbs/`);
    const built = fs.readdirSync(`${REPO}/storefront/public/cat-thumbs`).filter(f => imgHandles.includes(f.replace(/\.webp$/, "")));
    console.log(`✅ ${built.length}/${imgHandles.length} thumb repo public/cat-thumbs/-is (commit → image). Puudu: ${imgHandles.filter(h => !built.includes(h + ".webp")).join(", ") || "—"}`);
  }

  // ---- FAAS F: inv ----
  console.log("FAAS F: inv-taxonomy…");
  try { execSync(`cd ${REPO} && node scripts/check-taxonomy-invariants.mjs`, { stdio: "inherit" }); }
  catch (e) { console.error("⚠ inv-taxonomy FAIL — vaata üle enne deploy'd"); throw e; }

  console.log("\n✅ EXECUTE DB-faas valmis. Järgmine: git push mõlemad harud + coolify-deploy + smoke (eraldi orkestratsioon).");
  console.log(`Undo: node scripts/classifier-undo.mjs ${BATCH}  +  node scripts/etapp1-move-undo.mjs ${BATCH}`);
}

(async () => {
  try {
    if (EXECUTE) await runExecute(); else await runDry();
  } catch (e) {
    console.error(`\n❌ ABORT: ${e.message}`);
    process.exit(1);
  }
})();
