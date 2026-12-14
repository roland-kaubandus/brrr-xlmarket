#!/usr/bin/env node
// KIHT 2 folk-sõnavara DEFICIT-builder (HOOK-kutsuja sisend).
//
// HARD RULE #5: ÜKS transform (kiht2-vocab-gen.mjs), KAKS kutsujat:
//   (a) BACKFILL  — kogu L3-korpus üks kord (sisend = kõigi L3-de jsonl).
//   (b) HOOK      — SEE skript: leiab live-L3-d, millel pole veel folk-sõnavara
//                   reports/kiht2-sonavara-dry.json-is, ehitab vocab-gen sisend-jsonl'i.
//                   Deficit ⊇ delta: uus L3 (A2 / öine auto-create) = puudub OUT-ist → sisaldub.
//
// READ-ONLY: EI võta stack-lukku, EI kirjuta DB/Meili. Väljund = jsonl (--out või stdout).
// Pipeline-samm [7.35] jooksutab selle ENNE [7.4] kiht2-folk-sync'i (värske JSON → sync).
//
// Kasutus:
//   node scripts/kiht2-vocab-deficit.mjs --out /tmp/kiht2-deficit.jsonl
//   (siis, kui [ -s fail ]): node scripts/kiht2-vocab-gen.mjs --input <fail> --merge --budget 2
//
import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT_JSON = path.join(ROOT, "reports", "kiht2-sonavara-dry.json");

const arg = (f, d) => { const i = process.argv.indexOf(f); return i >= 0 ? process.argv[i + 1] : d; };
const OUT = arg("--out", "");            // jsonl sihtfail (tühi = stdout)
const MIN_N = parseInt(arg("--min-n", "1"), 10); // jäta productless (peidetud) L3-d välja

function resolveDb() {
  return execSync("docker ps --format '{{.Names}}' | grep '^db-k33g' | head -1", { encoding: "utf8" }).trim();
}

// Live-L3-d (mpath 2 punkti, ei kustutatud) + L1›L2 nimed + tootearv + kuni 3 näidis-pealkirja.
// json_agg → ÜKS blob → JSON.parse (väldib eraldaja-probleeme nimedes/pealkirjades).
const SQL = `
SELECT COALESCE(json_agg(row_to_json(x)), '[]'::json)::text FROM (
  SELECT
    l3.id                                   AS id,
    l3.l3name                               AS name,
    l1.name                                 AS l1,
    l2.name                                 AS l2,
    (SELECT count(*) FROM product_category_product pcp WHERE pcp.product_category_id = l3.id) AS n,
    (SELECT COALESCE(json_agg(t.title), '[]'::json) FROM (
       SELECT p.title
       FROM product_category_product pcp
       JOIN product p ON p.id = pcp.product_id
       WHERE pcp.product_category_id = l3.id AND p.title IS NOT NULL AND p.title <> ''
       ORDER BY p.id
       LIMIT 3
     ) t)                                    AS samples
  FROM (
    SELECT pc.id, pc.name AS l3name, pc.mpath,
           split_part(pc.mpath, '.', 1) AS l1id,
           split_part(pc.mpath, '.', 2) AS l2id
    FROM product_category pc
    WHERE pc.mpath IS NOT NULL
      AND (char_length(pc.mpath) - char_length(replace(pc.mpath, '.', ''))) = 2
      AND pc.deleted_at IS NULL
  ) l3
  LEFT JOIN product_category l1 ON l1.id = l3.l1id
  LEFT JOIN product_category l2 ON l2.id = l3.l2id
) x;
`;

function main() {
  const DB = resolveDb();
  if (!DB) { console.error("db-k33g konteinerit ei leitud (docker ps)"); process.exit(2); }

  const raw = execSync(`docker exec -i ${DB} psql -U xlmarket -d xlmarket -tA -v ON_ERROR_STOP=1 -f -`,
    { input: SQL, encoding: "utf8", maxBuffer: 1 << 30 }).trim();
  const live = JSON.parse(raw || "[]");

  // Juba-kaetud L3-d (OUT JSON-is olemas = on folk-sõnavara)
  const covered = new Set();
  if (fs.existsSync(OUT_JSON)) {
    try {
      for (const r of (JSON.parse(fs.readFileSync(OUT_JSON, "utf8")).l3 || [])) covered.add(r.id);
    } catch (e) { console.error(`HOIATUS: ${OUT_JSON} lugemine ebaõnnestus (${e.message}) — käsitlen kõiki kaetamatuna`); }
  }

  const deficit = live
    .filter((r) => Number(r.n) >= MIN_N && !covered.has(r.id))
    .map((r) => ({
      id: r.id,
      name: r.name,
      l1: r.l1 || "?",
      l2: r.l2 || "?",
      n: Number(r.n),
      samples: Array.isArray(r.samples) ? r.samples : [],
    }));

  const lines = deficit.map((d) => JSON.stringify(d)).join("\n");
  if (OUT) fs.writeFileSync(OUT, lines ? lines + "\n" : "");
  else if (lines) process.stdout.write(lines + "\n");

  console.error(`[kiht2-deficit] live-L3=${live.length} · kaetud=${covered.size} · DEFICIT=${deficit.length}${OUT ? ` → ${OUT}` : ""}`);
}

main();
