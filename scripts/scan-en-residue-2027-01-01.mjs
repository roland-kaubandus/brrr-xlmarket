// scripts/scan-en-residue-2027-01-01.mjs
// AVASTUS-SKÄNN (read-only, $0): leia ingliskeelsed jäägid ET spec-väärtustes + müügipunktides.
// SÕNASTIKU-PÕHINE tuvastus: kureeritud inglise-sõnaloend (materjalid + kirjeldav/tehniline inglise).
// Väljund: iga EN-termini tabamuste arv + spec/sp jaotus + näited → glossary ehituse sisend.
//   node scripts/scan-en-residue-2027-01-01.mjs

import { execSync } from "node:child_process";
import fs from "node:fs";

const DB = execSync("docker ps --format '{{.Names}}' | grep '^db-k33g' | grep -v worker | head -1", { encoding: "utf8" }).trim();
const psqlAt = (sql) => execSync(`docker exec -i ${DB} psql -U xlmarket -d xlmarket -At -f -`, { input: sql, encoding: "utf8", maxBuffer: 1 << 30 });

// INGLISE-TUVASTUS-SÕNASTIK (whole-word, case-insensitive). Terminid, mis EI tohi ET-tekstis olla.
// Materjalid + värvid + kirjeldavad/tehnilised inglise sõnad. Abbrevatuurid (PVC/PP/PE/ABS) eraldi,
// sest rahvusvahelised — aga liit-terminid (Copolymer PP) püüame fraasina.
const EN_WORDS = [
  // materjalid
  "steel","stainless","aluminum","aluminium","plastic","rubber","nylon","copolymer","coating",
  "surface","carbon","spring","iron","alloy","polyester","cotton","leather","wood","wooden","glass",
  "ceramic","silicone","foam","mesh","fabric","canvas","brass","copper","zinc","galvanized","galvanised",
  "chrome","chromed","powder","coated","plated","cast","die-cast","diecast","wrought","tempered",
  "acrylic","polycarbonate","polypropylene","polyethylene","oxford","velvet","linen","wool","bamboo",
  "resin","fiberglass","composite","titanium","magnesium","vinyl","neoprene","nitrile","latex",
  // värvid
  "black","white","silver","golden","grey","gray","brown","blue","green","yellow","orange","purple","pink","beige",
  // kirjeldav / tehniline
  "with","and","for","the","heavy","duty","waterproof","water-resistant","resistant","adjustable",
  "portable","foldable","durable","premium","quality","material","size","weight","length","width",
  "height","power","voltage","type","model","color","colour","package","includes","including","features",
  "feature","design","easy","install","installation","removable","non-slip","anti-slip","lightweight",
  "compact","universal","professional","outdoor","indoor","capacity","diameter","thickness","stable",
];
// Liit-fraasid (prioriteet, püütakse enne üksik-sõnu)
const EN_PHRASES = [
  "die-cast aluminum","die cast aluminum","spring steel","carbon steel","stainless steel",
  "surface coating","copolymer pp","powder coated","water resistant","heavy duty","non slip",
];

const wordRe = new Map(EN_WORDS.map(w => [w, new RegExp(`(?:^|[^a-zäöüõ])${w.replace(/[-]/g,"[\\s-]?")}(?:$|[^a-zäöüõ])`, "i")]));
const phraseRe = new Map(EN_PHRASES.map(p => [p, new RegExp(p.replace(/[\s-]+/g,"[\\s-]+"), "i")]));

function walkSpecs(specs, sink) {
  if (!specs || typeof specs !== "object") return;
  for (const [k, v] of Object.entries(specs)) {
    if (typeof v === "string") sink(v, "spec", k);
    else if (v && typeof v === "object" && typeof v.d === "string") sink(v.d, "spec", k);
  }
}

const raw = psqlAt(`
SELECT jsonb_build_object(
  'sku', metadata->>'vevor_sku',
  'specs', metadata->'specs',
  'sp', jsonb_build_array(
    metadata->>'selling_point_1_et', metadata->>'selling_point_2_et',
    metadata->>'selling_point_3_et', metadata->>'selling_point_4_et',
    metadata->>'selling_point_5_et')
)::text
FROM product WHERE deleted_at IS NULL AND metadata->'specs' IS NOT NULL;`);

const hit = new Map();      // term → {spec, sp, ex:Set}
const prodHit = new Set();  // SKU-d, kus ≥1 tabamus
const specFieldHit = new Map(); // spec-field-key → count (millised spec-väljad lekivad)

function rec(term, field, value, sku, specKey) {
  if (!hit.has(term)) hit.set(term, { spec: 0, sp: 0, ex: new Set() });
  const h = hit.get(term); h[field]++;
  if (h.ex.size < 4) h.ex.add(`[${field}${specKey ? ":" + specKey : ""}] ${value}`);
  prodHit.add(sku);
  if (field === "spec" && specKey) specFieldHit.set(specKey, (specFieldHit.get(specKey) || 0) + 1);
}

let nProd = 0;
for (const line of raw.trim().split("\n")) {
  if (!line.startsWith("{")) continue;
  let row; try { row = JSON.parse(line); } catch { continue; }
  nProd++;
  const scan = (value, field, specKey) => {
    if (!value) return;
    for (const [p, re] of phraseRe) if (re.test(value)) rec(p, field, value, row.sku, specKey);
    for (const [w, re] of wordRe) if (re.test(value)) rec(w, field, value, row.sku, specKey);
  };
  walkSpecs(row.specs, (v, f, k) => scan(v, f, k));
  for (const sp of (row.sp || [])) scan(sp, "sp");
}

const ranked = [...hit.entries()].sort((a, b) => (b[1].spec + b[1].sp) - (a[1].spec + a[1].sp));

let out = `# EN-jääk skänn (sõnastiku-põhine) — ET spec-väärtused + müügipunktid — ${new Date().toISOString().slice(0,10)}\n\n`;
out += `Tooteid skännitud: ${nProd} | tooteid ≥1 EN-tabamusega: ${prodHit.size}\n\n`;
out += `## Lekkivad spec-väljad (field-key · tabamusi)\n\n`;
for (const [k, c] of [...specFieldHit.entries()].sort((a,b)=>b[1]-a[1])) out += `- ${k}: ${c}\n`;
out += `\n## EN-terminid (termin · kokku · spec/sp · näited)\n\n`;
for (const [t, h] of ranked) {
  out += `- **${t}** · ${h.spec + h.sp} · spec=${h.spec} sp=${h.sp}\n`;
  for (const ex of h.ex) out += `    - ${ex.slice(0, 140)}\n`;
}
const REPORT = "/opt/xlmarket-github/reports/en-residue-scan-2027-01-01.md";
fs.writeFileSync(REPORT, out);
console.log(`Tooteid: ${nProd} | ≥1 EN-tabamusega: ${prodHit.size}`);
console.log(`\nEN-terminid (sagedus):`);
for (const [t, h] of ranked) console.log(`  ${t.padEnd(20)} ${String(h.spec + h.sp).padStart(5)}  (spec=${h.spec} sp=${h.sp})`);
console.log(`\nTäisraport: ${REPORT}`);
