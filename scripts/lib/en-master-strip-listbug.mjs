// en-master-strip-listbug.mjs — deterministlik STRIP loend-bugile (punkt 1, 2026-12-17)
//
// LOEND-BUG: addMetric teisendas AINULT loendi VIIMASE elemendi, mis oli ühiku kõrval:
//   "12, 18, 24, and 30 inches"  →  "12, 18, 24, and 76.2 cm (30 inches)"  (VALE segaühik)
// STRIP pöörab vale-teisendatud viimase elemendi tagasi imperiaaliks → kogu loend jälle ühtlane:
//   "12, 18, 24, and 76.2 cm (30 inches)"  →  "12, 18, 24, and 30 inches"
//
// OHUTUS:
//  - Nõuab loend-prefiksit (≥1 eraldajat → ≥2 arvu) ENNE metric+sulg → üksik-teisendus EI puutu.
//  - Koma-kümnend ("0,6 cm") kaitstud: koma-eraldaja NÕUAB järgnevat tühikut (", "); "0,6" ei lähe.
//  - Sulus PEAB olema imperiaal-ühik (in/inch/ft/foot/"), muidu ei ole see loend-bugi teisendus.
//  - $0, ILMA LLM-ita, proosat/muid lauseid EI puuduta — ainult täpne artefakt.

// Loend-separaator: koma + ≥1 tühik, VÕI kaldkriips (tühikutega või ilma).
const SEP = '(?:,[ \\t]+|[ \\t]*\\/[ \\t]*)';
// Bare imperiaal-arv (võib olla murd "1-3/8" või kümnend punktiga). Lihtsustus: numbrid + valikuline punkt-kümnend.
const NUM = '\\d+(?:\\.\\d+)?';
// Imperiaal-ühik sulus.
const IMP_UNIT = '(?:in|inch|inches|ft|foot|feet|")';

// Põhimuster: (loend-prefiks)(metric-arv)(sp)(metric-ühik) ((imperiaal-sisu ühikuga))
// group1 = loend-prefiks "12, 18, 24, and "
// group2 = metric "76.2"  (visatakse)
// group3 = metric-ühik "cm" (visatakse)
// group4 = imperiaal-sisu "30 inches" (jääb)
// NB: nõua ≥2 prefiks-arvu ({2,}) → loend-bugil on ≥3 elementi. Väldib vale-positiivi
// nagu "Tesla Model 3, 45.7 cm (18 in)" kus "3," on mudeli-number (1 prefiks), MITTE mõõdu-loend,
// ja "45.7 cm (18 in)" on ÕIGE üksik-teisendus. 1-prefiksiline on mitmeti-mõistetav → re-GEN, mitte strip.
const LISTBUG_RE = new RegExp(
  '((?:' + NUM + '[ \\t]*' + SEP + '){2,}(?:and |or )?)' +   // g1: ≥2 arv+sep (st ≥3 arvu loend)
  '(' + NUM + ')[ \\t]*(cm|mm|m)[ \\t]*' +                 // g2 metric-arv, g3 metric-ühik
  '\\((' + '[^)]*\\b' + IMP_UNIT + '\\b[^)]*' + ')\\)',    // g4: sulg PEAB sisaldama imperiaal-ühikut
  'gi'
);

/**
 * Strip loend-bug artefakt tekstist. Tagastab { out, hits } — hits = parandatud artefaktide arv.
 * Muudab AINULT loend-bugi; muu tekst puutumata.
 */
export function stripListBug(text) {
  if (!text || typeof text !== 'string') return { out: text, hits: 0 };
  let hits = 0;
  const out = text.replace(LISTBUG_RE, (m, g1, g2, g3, g4) => {
    hits++;
    // g1 (loend-prefiks) + g4 (imperiaal). Puhasta topelt-tühik liitekohal.
    return (g1 + g4).replace(/[ \t]{2,}/g, ' ');
  });
  return { out, hits };
}

export { LISTBUG_RE };
