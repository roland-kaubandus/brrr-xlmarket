// scripts/material-translate-dry-2027-01-01.mjs
// KUIV-ANALÜÜS (read-only $0): mõõda deterministliku materjali-tõlke katvus spec-väljadel.
// Enne/pärast: mitu välja sisaldab EN-materjali-terminit enne transformi vs pärast (= LLM-jääk).
//   node scripts/material-translate-dry-2027-01-01.mjs

import { execSync } from "node:child_process";
import fs from "node:fs";
import { translateMaterial } from "./lib/translate-materials.mjs";
import { MATERIAL_KEY_RE } from "./lib/material-field-keys.mjs";

const DB = execSync("docker ps --format '{{.Names}}' | grep '^db-k33g' | grep -v worker | head -1", { encoding: "utf8" }).trim();
const psqlAt = (sql) => execSync(`docker exec -i ${DB} psql -U xlmarket -d xlmarket -At -f -`, { input: sql, encoding: "utf8", maxBuffer: 1 << 30 });

// Lai EN-materjali/värvi detektor (PÄRAST-kontroll). EI sisalda valepositiive (pink/model/type-standard).
const EN_CHECK = ["steel","stainless","aluminum","aluminium","plastic","rubber","nylon","copolymer","coating","coated",
  "surface","carbon","spring","iron","alloy","polyester","cotton","leather","wood","wooden","glass","ceramic","silicone",
  "foam","mesh","fabric","canvas","brass","copper","zinc","galvanized","galvanised","chrome","chromed","powder","plated",
  "cast","wrought","tempered","acrylic","polycarbonate","polypropylene","polyethylene","oxford","velvet","linen","wool",
  "bamboo","resin","fiberglass","fibreglass","composite","titanium","vinyl","neoprene","nitrile","latex","corten",
  "black","white","grey","gray","brown","beige","golden","matte","gradient","vanadium","honeycomb","woven","fill",
  "premium","waterproof","fire-resistant","frame","corner","board","particle","split","skin","pearl","density"];
// ACCEPTED loansõnad/ühikud/koodid — standardne eesti kasutus, EI ole "inglise jääk"
const ACCEPT = new Set(["oxford","corten","gradient","premium","mesh","foam","memory","neodymium","peach","solid",
  "pu","pp","pe","tpu","abs","mdf","wpc","pvc","eva","tpr","epp","secc","sus","pet","hips","pc","xpe","nichrome","p2"]);
const L = "A-Za-zÄÖÜÕäöüõŠŽšž";
const gRe = new RegExp(`(?<![${L}0-9])(${EN_CHECK.map(w=>w.replace(/[-]/g,"[\\s-]?")).join("|")})(?![${L}])`, "gi");
const checkRe = new RegExp(`(?<![${L}0-9])(?:${EN_CHECK.map(w=>w.replace(/[-]/g,"[\\s-]?")).join("|")})(?![${L}])`, "i");
// residue = EN-hit, mis EI ole ACCEPT-loansõna
const residueHits = (v) => { const out=[]; gRe.lastIndex=0; let m; while((m=gRe.exec(v||""))) if(!ACCEPT.has(m[1].toLowerCase())) out.push(m[1].toLowerCase()); return out; };
const firstEn = (v) => { const h = residueHits(v); return h[0]||null; };

const raw = psqlAt(`
SELECT jsonb_build_object('sku', metadata->>'vevor_sku', 'specs', metadata->'specs')::text
FROM product WHERE deleted_at IS NULL AND metadata->'specs' IS NOT NULL;`);

let nFields = 0, nHadEn = 0, nCleanAfter = 0, nResidueAfter = 0, nFullyDet = 0;
const cleanEx = [], residueEx = [];
const residueWords = new Map();

for (const line of raw.trim().split("\n")) {
  if (!line.startsWith("{")) continue;
  let row; try { row = JSON.parse(line); } catch { continue; }
  const specs = row.specs; if (!specs) continue;
  for (const [k, v] of Object.entries(specs)) {
    if (!MATERIAL_KEY_RE.test(k)) continue;
    const val = typeof v === "string" ? v : (v && typeof v.d === "string" ? v.d : null);
    if (!val) continue;
    nFields++;
    const hadEn = residueHits(val).length > 0;
    if (!hadEn) continue;
    nHadEn++;
    const { result, changed } = translateMaterial(val);
    const stillEn = residueHits(result).length > 0;
    if (!stillEn) {
      nCleanAfter++;
      if (changed) nFullyDet++;
      if (cleanEx.length < 15) cleanEx.push(`${val}  →  ${result}`);
    } else {
      nResidueAfter++;
      const w = firstEn(result);
      if (w) residueWords.set(w.toLowerCase(), (residueWords.get(w.toLowerCase())||0)+1);
      if (residueEx.length < 25) residueEx.push(`[${k}] ${val}  →  ${result}`);
    }
  }
}

let out = `# Materjali-tõlke KUIV-analüüs — ${new Date().toISOString().slice(0,10)}\n\n`;
out += `Spec materjal/värv/tüüp-välju kokku: ${nFields}\n`;
out += `…neist EN-terminiga (ENNE): **${nHadEn}**\n`;
out += `…deterministlik transform → PUHTAKS: **${nCleanAfter}** (neist reaalselt muudetud ${nFullyDet})\n`;
out += `…jääk EN pärast transformi (→ LLM): **${nResidueAfter}**\n\n`;
out += `Deterministlik katvus: **${(nCleanAfter/nHadEn*100).toFixed(1)}%** EN-väljadest\n\n`;
out += `## Jääk-EN sõnad (LLM-vajadus)\n\n`;
for (const [w,c] of [...residueWords.entries()].sort((a,b)=>b[1]-a[1])) out += `- ${w}: ${c}\n`;
out += `\n## Näited — deterministlik PUHTAKS\n\n`;
for (const e of cleanEx) out += `- ${e}\n`;
out += `\n## Näited — JÄÄK (LLM)\n\n`;
for (const e of residueEx) out += `- ${e}\n`;

const REPORT = "/opt/xlmarket-github/reports/material-translate-dry-2027-01-01.md";
fs.writeFileSync(REPORT, out);
console.log(out.split("\n## Näited")[0]);
console.log(`Täisraport: ${REPORT}`);
