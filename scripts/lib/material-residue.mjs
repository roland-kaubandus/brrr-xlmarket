// scripts/lib/material-residue.mjs
// SSoT: inglise-materjali/värvi JÄÄGI detektor (kasutavad kuiv-analüüs, backfill-runner, öine hook).
// "re-skänn 0" = 0 PÄRIS inglise terminit. ACCEPT = loansõnad/ühikud/koodid, mis on
// standardne eesti kasutus (Oxford, Corten, memory foam, "N mesh", materjali-koodid) → EI ole "jääk".
// Üks loend, mitu kutsujat (HARD RULE #5) — et jääk-mõõt ei lahkneks kutsujate vahel.

const L = "A-Za-zÄÖÜÕäöüõŠŽšž"; // eesti tähestik sõna-piiriks

// Lai EN-materjali/värvi detektor. EI sisalda valepositiive (pink=pink, model=Tesla, "Type 2"=IEC).
export const EN_CHECK = [
  "steel","stainless","aluminum","aluminium","plastic","rubber","nylon","copolymer","coating","coated",
  "surface","carbon","spring","iron","alloy","polyester","cotton","leather","wood","wooden","glass","ceramic","silicone",
  "foam","mesh","fabric","canvas","brass","copper","zinc","galvanized","galvanised","chrome","chromed","powder","plated",
  "cast","wrought","tempered","acrylic","polycarbonate","polypropylene","polyethylene","oxford","velvet","linen","wool",
  "bamboo","resin","fiberglass","fibreglass","composite","titanium","vinyl","neoprene","nitrile","latex","corten",
  "black","white","grey","gray","brown","beige","golden","matte","gradient","vanadium","honeycomb","woven","fill",
  "premium","waterproof","fire-resistant","frame","corner","board","particle","split","skin","pearl","density",
];

// ACCEPTED loansõnad/ühikud/koodid — standardne eesti kasutus, EI ole "inglise jääk".
export const ACCEPT = new Set([
  "oxford","corten","gradient","premium","mesh","foam","memory","neodymium","peach","solid",
  "pu","pp","pe","tpu","abs","mdf","wpc","pvc","eva","tpr","epp","secc","sus","pet","hips","pc","xpe","nichrome","p2",
]);

const gRe = new RegExp(`(?<![${L}0-9])(${EN_CHECK.map(w => w.replace(/[-]/g, "[\\s-]?")).join("|")})(?![${L}])`, "gi");

/** Tagastab jääk-EN hitid (ACCEPT välja arvatud). */
export function residueHits(v) {
  const out = [];
  gRe.lastIndex = 0;
  let m;
  while ((m = gRe.exec(v || ""))) if (!ACCEPT.has(m[1].toLowerCase())) out.push(m[1].toLowerCase());
  return out;
}

/** Kas stringis on PÄRIS inglise jääk (mitte loansõna)? */
export function hasResidue(v) { return residueHits(v).length > 0; }

/** Esimene jääk-sõna või null. */
export function firstResidue(v) { const h = residueHits(v); return h[0] || null; }
