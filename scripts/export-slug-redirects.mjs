#!/usr/bin/env node
/**
 * export-slug-redirects.mjs — dump slug_redirect (+ product_redirect) tabelid faili
 * storefront/lib/slug-redirects.generated.json, et edge-middleware saaks 301-d serveerida
 * sõltuvuseta in-memory lookup'iga.
 *
 * KAKS DB-režiimi (HARD RULE #5 — üks skript, mõlemad kutsujad):
 *   - pg-klient (vaikimisi): host-pg localhost:5435 + PGPASSWORD (vana VPS / feed-sync.sh).
 *   - --via-docker <konteiner> (k33g deploy): `docker exec <konteiner> psql` — PAROOLI-VABA
 *     (k33g hostil pole PGPASSWORD-i). coolify-deploy.sh kasutab seda regen-sammus.
 *
 * Jookseb AUTOMAATSELT deploy'l (coolify-deploy.sh), MITTE käsitsi. Rebuild+redeploy võtab muudatuse.
 */

import { writeFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = resolve(ROOT, "storefront/lib/slug-redirects.generated.json");

const argv = process.argv.slice(2);
const dockerIdx = argv.indexOf("--via-docker");
const DOCKER_CONTAINER = dockerIdx !== -1 ? argv[dockerIdx + 1] : null;

const CAT_SQL =
  "SELECT from_slug, to_slug FROM slug_redirect WHERE expires_at IS NULL OR expires_at > NOW() ORDER BY from_slug";
// Tühi-kategooria loogika (Tarmo 2026-12-31): redirect, mille from_slug on VEEL ELUS
// taksonoomia-kategooria, EI ole päris ümbernimi (päris merge/rename kustutab lähte).
// Elus-lähte = kategooria ajutiselt tühi → 302 (ajutine, täitub hiljem). Elus+tootega
// = kättesaadav (jäta redirect välja, self-heal). Lähte kustutatud = päris ümbernimi → 301.
// Loeme iga elus-from_slug'i alampuu (rekursiivne) mittekustutatud tootearvu.
const LIVE_SRC_SQL = `
WITH RECURSIVE live_src AS (
  SELECT pc.id, pc.handle
  FROM product_category pc
  WHERE pc.deleted_at IS NULL
    AND pc.handle IN (SELECT from_slug FROM slug_redirect)
), subtree AS (
  SELECT handle AS src, id AS cat_id FROM live_src
  UNION ALL
  SELECT s.src, c.id FROM product_category c
  JOIN subtree s ON c.parent_category_id = s.cat_id
  WHERE c.deleted_at IS NULL
)
SELECT s.src, COUNT(DISTINCT p.id) AS cnt
FROM subtree s
LEFT JOIN product_category_product pcp ON pcp.product_category_id = s.cat_id
LEFT JOIN product p ON p.id = pcp.product_id AND p.deleted_at IS NULL
GROUP BY s.src`;
const PROD_SQL = "SELECT from_handle, to_category_handle FROM product_redirect ORDER BY from_handle";
// P11 (migration 013): toote-handle → uus toote-handle (/toode/{vana} → /toode/{uus})
const PROD_HANDLE_SQL = "SELECT from_handle, to_handle FROM product_handle_redirect ORDER BY from_handle";

// ── DB-režiim: docker exec psql (parooli-vaba) ──
function queryViaDocker(sql) {
  const out = execFileSync(
    "docker",
    ["exec", DOCKER_CONTAINER, "psql", "-U", "xlmarket", "-d", "xlmarket", "-tA", "-F", "\t", "-c", sql],
    { encoding: "utf8" },
  );
  return out.split("\n").map((l) => l.trim()).filter(Boolean).map((l) => l.split("\t"));
}

async function fetchAll() {
  if (DOCKER_CONTAINER) {
    const catRows = queryViaDocker(CAT_SQL).map(([from_slug, to_slug]) => ({ from_slug, to_slug }));
    const liveCounts = new Map();
    for (const [src, cnt] of queryViaDocker(LIVE_SRC_SQL)) liveCounts.set(src, Number(cnt));
    let prodRows = [];
    try {
      prodRows = queryViaDocker(PROD_SQL).map(([from_handle, to_category_handle]) => ({ from_handle, to_category_handle }));
    } catch (err) {
      if (/relation .*product_redirect.* does not exist|42P01/.test(String(err.stderr || err.message))) {
        console.warn("product_redirect tabel puudub → productRedirects tühi.");
      } else throw err;
    }
    let prodHandleRows = [];
    try {
      prodHandleRows = queryViaDocker(PROD_HANDLE_SQL).map(([from_handle, to_handle]) => ({ from_handle, to_handle }));
    } catch (err) {
      if (/relation .*product_handle_redirect.* does not exist|42P01/.test(String(err.stderr || err.message))) {
        console.warn("product_handle_redirect tabel puudub (migration 013 pole jooksnud) → productHandleRedirects tühi.");
      } else throw err;
    }
    return { catRows, prodRows, prodHandleRows, liveCounts };
  }

  // pg-klient (PGPASSWORD)
  const pg = (await import("pg")).default;
  const client = new pg.Client({
    host: "localhost",
    port: 5435,
    user: "xlmarket",
    password: process.env.PGPASSWORD,
    database: "xlmarket",
  });
  await client.connect();
  try {
    const { rows: catRows } = await client.query(CAT_SQL);
    const liveCounts = new Map();
    {
      const res = await client.query(LIVE_SRC_SQL);
      for (const r of res.rows) liveCounts.set(r.src, Number(r.cnt));
    }
    let prodRows = [];
    try {
      const res = await client.query(PROD_SQL);
      prodRows = res.rows;
    } catch (err) {
      if (err.code === "42P01") {
        console.warn("product_redirect tabel puudub (migratsioon 003 pole jooksnud) → productRedirects tühi.");
      } else throw err;
    }
    let prodHandleRows = [];
    try {
      const res = await client.query(PROD_HANDLE_SQL);
      prodHandleRows = res.rows;
    } catch (err) {
      if (err.code === "42P01") {
        console.warn("product_handle_redirect tabel puudub (migratsioon 013 pole jooksnud) → productHandleRedirects tühi.");
      } else throw err;
    }
    return { catRows, prodRows, prodHandleRows, liveCounts };
  } finally {
    await client.end();
  }
}

const { catRows, prodRows, prodHandleRows, liveCounts } = await fetchAll();

// Jaota: päris ümbernimed (lähte kustutatud) → 301; elus+tühi → 302; elus+tootega → jäta välja.
const map = {};      // permanent (301)
const tempMap = {};  // ajutine tühi-kategooria kollaps (302)
const omitted = [];  // elus kategooria tootega — redirect jäetakse välja (self-heal, kättesaadav)
for (const row of catRows) {
  if (liveCounts.has(row.from_slug)) {
    if (liveCounts.get(row.from_slug) === 0) {
      tempMap[row.from_slug] = row.to_slug;
    } else {
      omitted.push(`${row.from_slug} (${liveCounts.get(row.from_slug)} toodet)`);
    }
  } else {
    map[row.from_slug] = row.to_slug;
  }
}
const productMap = {};
for (const row of prodRows) productMap[row.from_handle] = row.to_category_handle;
const productHandleMap = {};
for (const row of prodHandleRows) productHandleMap[row.from_handle] = row.to_handle;

const payload = {
  generatedAt: new Date().toISOString(),
  count: Object.keys(map).length,
  temporaryCount: Object.keys(tempMap).length,
  productCount: prodRows.length,
  productHandleCount: prodHandleRows.length,
  redirects: map,
  temporaryRedirects: tempMap,
  productRedirects: productMap,
  productHandleRedirects: productHandleMap,
};

writeFileSync(OUT, JSON.stringify(payload, null, 2) + "\n");
console.log(
  `Wrote ${Object.keys(map).length} permanent(301) + ${Object.keys(tempMap).length} temporary(302, tühi-kategooria) category + ${prodRows.length} product→category + ${prodHandleRows.length} product→product redirects to ${OUT}`,
);
if (Object.keys(tempMap).length) console.log(`  302 (elus+tühi): ${Object.keys(tempMap).join(", ")}`);
if (omitted.length) console.log(`  ⚠️  redirect jäetud VÄLJA (elus kategooria tootega — oli stale 301): ${omitted.join(", ")}`);
