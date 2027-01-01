// scripts/lib/translate-materials.mjs
// MATERJALI/VÄRVI deterministlik tõlge-transform (SSoT, HARD RULE #5).
// Üks transform, kaks kutsujat: backfill-runner (kogu korpus) + öine pipeline-hook (delta).
// Loeb backend/src/data/material-glossary.yaml miniparseriga (yaml-libi repos pole — sama muster kui content-gen.mjs).
// Rakendab AINULT status:locked termineid (review = LLM/jääb, ohutu vaikimisi HARD RULE #6).
// Longest-match-first, sõna-piiriga, case-insensitive. KOODID EI puutu (600D, Q235, N42, PP, PE, PU, PVC, ABS, TPU ...).

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const GLOSSARY_PATH = path.resolve(__dirname, "../../backend/src/data/material-glossary.yaml");

const L = "A-Za-zÄÖÜÕäöüõŠŽšž"; // eesti tähestik sõna-piiriks

// miniparser — lame + ennustatav vorm (sama kui content-gen.mjs loadGlossary), + ru väli
function parseGlossary(raw) {
  const entries = [];
  let cur = null;
  const flush = () => { if (cur && cur.en && cur.et) entries.push(cur); cur = null; };
  for (const line of raw.split("\n")) {
    const t = line.replace(/\s+#.*$/, "");
    const mEn = t.match(/^\s*-\s+en:\s*"(.*)"\s*$/);
    if (mEn) { flush(); cur = { en: mEn[1], et: null, ru: null, aliases: [], status: null }; continue; }
    if (!cur) continue;
    const mEt = t.match(/^\s+et:\s*"(.*)"\s*$/); if (mEt) { cur.et = mEt[1]; continue; }
    const mRu = t.match(/^\s+ru:\s*"(.*)"\s*$/); if (mRu) { cur.ru = mRu[1]; continue; }
    const mSt = t.match(/^\s+status:\s*(\w+)/); if (mSt) { cur.status = mSt[1]; continue; }
    const mAl = t.match(/^\s+aliases:\s*\[(.*)\]/);
    if (mAl) { cur.aliases = mAl[1].split(",").map(s => s.trim().replace(/^"|"$/g, "")).filter(Boolean); continue; }
  }
  flush();
  return entries;
}

function loadGlossary() {
  const entries = parseGlossary(fs.readFileSync(GLOSSARY_PATH, "utf8"));
  const out = [];
  for (const e of entries) {
    if (e.status !== "locked") continue; // AINULT locked deterministlikult
    for (const k of [e.en, ...(e.aliases || [])].filter(Boolean)) out.push({ key: k, et: e.et });
  }
  out.sort((a, b) => b.key.length - a.key.length); // longest-match-first
  for (const e of out) {
    const pat = e.key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\\?[-\s]+/g, "[\\s-]+");
    e.re = new RegExp(`(?<![${L}0-9])${pat}(?![${L}])`, "gi");
  }
  return out;
}

let GLOSSARY = null;

/** Tõlgi üks string. Tagastab { result, changed }. */
export function translateMaterial(value) {
  if (!value || typeof value !== "string") return { result: value, changed: false };
  if (!GLOSSARY) GLOSSARY = loadGlossary();
  let s = value;
  for (const e of GLOSSARY) { e.re.lastIndex = 0; s = s.replace(e.re, e.et); }
  s = s.replace(/[ \t]{2,}/g, " ").trim();
  return { result: s, changed: s !== value };
}

/** Kas stringis on veel (locked-glossary) EN-termineid? Tagastab leitud võtmed. */
export function detectResidue(value) {
  if (!value || typeof value !== "string") return [];
  if (!GLOSSARY) GLOSSARY = loadGlossary();
  const found = [];
  for (const e of GLOSSARY) { e.re.lastIndex = 0; if (e.re.test(value)) found.push(e.key); }
  return found;
}

export function _glossarySize() { if (!GLOSSARY) GLOSSARY = loadGlossary(); return GLOSSARY.length; }
