#!/usr/bin/env node
// content-gen.mjs — SISU-GENERAATOR transform (HARD RULE #5 SSoT: üks transform, kaks kutsujat).
//
// EESMÄRK: EN master (rich_description / title / specs / selling-bullets) → NATIIV ET-SEO sisu.
//   MITTE tõlge-tõlkest (vana juuni-ET oli tõlge VEVOR-i masintõlkest). Läheme tagasi ORIGINAAL
//   EN-allikani ja KOMPONEERIME loomuliku eesti e-poe teksti. Kus EN-rich puudub (~4783 toodet),
//   komponeerime struktuurist (title+specs+bullets) — ei tõlgi olematut/junki.
//
// GLOSSARY: backend/src/data/glossary.yaml (185 kirjet) → term-blokk promptis (prompt-cached).
//   Adherence (longest-match-first) EI jõustu promptis — jõustub eraldi MÕÕTJAS (glossary-adherence.mjs).
//
// KUTSUJAD (HARD RULE #5):
//   (a) backfill-runner  — kogu korpus üks kord   (scripts/content-gen-run.mjs --all)
//   (b) pipeline-hook    — öine delta, sama transform (import-pipeline.sh uus samm, hiljem)
// Sama kood → backfill ja hook ei lahkne kunagi.

import fs from 'node:fs';
// API-KUTSE — SSoT lib/llm-client.mjs (Faas 2, HARD RULE #5). task="content": kulu omistatav; recordSpend ühes kohas.
// Truncation-retry (N3, max_tokens → tõsta lagi + ehita keha uuesti) jääb SIIA — see on content-gen-spetsiifiline
// (vajab keha uuestiehitust), mida tsentraalne retry ei kata. 429/5xx/usage-limit/degrade käib kliendi sees.
import { callMessages } from './llm-client.mjs';

const DEFAULT_MODEL = 'claude-sonnet-5';

// ---------------------------------------------------------------------------
// 0. LOCALE-PARAMEETRID (HARD RULE #14 — uus keel = profiil + tõlked, 0 koodimuudatust)
// ---------------------------------------------------------------------------
// Sisu-välja nimed on locale-sufiksiga (title_et / title_ru …), samamoodi nagu storefront WP2
// loeb `_${locale}` võtmeid. fieldKeys('et') annab olemasolevad ET-väljad → ET käitumine muutumatu.
export function fieldKeys(locale = 'et') {
  return {
    title: `title_${locale}`,
    description: `description_${locale}`,
    selling: `selling_points_${locale}`,
    rich: `sanitized_rich_description_${locale}`,
  };
}

// Keele-spetsiifilised prompti-tükid tulevad locale-profiilist (config/locales/<loc>.json → contentGen).
// Kutsuja (content-gen-run / pipeline-content-gen) loeb profiili ja annab `cg` siia sisse. Vaikimisi = ET,
// mis annab PRÄEGU-identse prompti (byte-identical → 0 ET-regen). Uue keele lisamine = AINULT profiili-fail.
export const CG_DEFAULT = {
  authorRole: 'eesti e-kaubanduse sisukirjutaja',  // "Oled <authorRole> (SEO-copywriter) …"
  contentAdjGen: 'eestikeelse',                     // "loomuliku, müüva <contentAdjGen> tootesisu" (omastav)
  contentAdjNom: 'eestikeelne',                     // "Loo <contentAdjNom> tootesisu" (nimetav)
  storeVoice: 'eesti e-pood',                       // "nagu <storeVoice> ise kirjutaks"
  seoTag: 'ET-SEO',                                 // "STIIL (natiiv <seoTag>)"
  langNoun: 'eesti keel',                           // "Loomulik, ladus <langNoun>."
  langCode: 'ET',                                   // "kanoonilised <langCode>-vasted", "<langCode>-terminit"
  outputLangSuffix: '',                             // ET = tühi (lisab 0 teksti); RU = " KÕIK sisuväljad KIRJUTA VENE KEELES."
};

// ---------------------------------------------------------------------------
// 1. GLOSSARY LAADIMINE (miniparser — yaml-libi pole; formaat on lame + ennustatav)
// ---------------------------------------------------------------------------
// targetLocale = sihtkeele YAML-võti (et / ru …). Glossary-rida: `- en: "…"` + `<targetLocale>: "…"`.
// `cur.et` hoiab sihtkeele väärtust (nimi ajalooline; ET-kutsujad ei murdu). Puuduv sihtkeel → rida vahele.
export function loadGlossary(yamlPath, targetLocale = 'et') {
  const raw = fs.readFileSync(yamlPath, 'utf8');
  const lines = raw.split('\n');
  const entries = [];
  let cur = null;
  const targetRe = new RegExp(`^\\s+${targetLocale}:\\s*"(.*)"\\s*$`);
  const flush = () => { if (cur && cur.en && cur.et) entries.push(cur); cur = null; };
  for (const line of lines) {
    const trimmed = line.replace(/\s+#.*$/, ''); // eemalda rea-lõpu kommentaar
    const mEn = trimmed.match(/^\s*-\s+en:\s*"(.*)"\s*$/);
    if (mEn) { flush(); cur = { en: mEn[1], et: null, aliases: [], status: null, freq: 0 }; continue; }
    if (!cur) continue;
    const mEt = trimmed.match(targetRe);
    if (mEt) { cur.et = mEt[1]; continue; }
    const mStatus = trimmed.match(/^\s+status:\s*(\w+)/);
    if (mStatus) { cur.status = mStatus[1]; continue; }
    const mFreq = trimmed.match(/^\s+freq:\s*(\d+)/);
    if (mFreq) { cur.freq = parseInt(mFreq[1], 10); continue; }
    const mAlias = trimmed.match(/^\s+aliases:\s*\[(.*)\]/);
    if (mAlias) {
      cur.aliases = mAlias[1].split(',').map(s => s.trim().replace(/^"|"$/g, '')).filter(Boolean);
      continue;
    }
  }
  flush();
  return entries;
}

// Ehita promptis-kasutatav term-blokk + adherence-mõõtja jaoks longest-match-first nimekiri.
export function buildGlossaryAssets(entries) {
  // Prompt-blokk: "EN (/ alias) → ET" read. Ainult locked (defer freq=0 → ei esine korpuses).
  const locked = entries.filter(e => e.status === 'locked');
  const termBlock = locked
    .sort((a, b) => b.freq - a.freq)
    .map(e => {
      const ens = [e.en, ...e.aliases];
      return `${ens.join(' / ')} → ${e.et}`;
    })
    .join('\n');

  // Adherence match-nimekiri: KÕIK EN-vormid (en+aliases), sorted PIKKUSE järgi kahanevalt
  // (longest-match-first — "hardware mounting" enne "hardware").
  const matchList = [];
  for (const e of entries) {
    for (const enForm of [e.en, ...e.aliases]) {
      matchList.push({ en: enForm, et: e.et, status: e.status });
    }
  }
  matchList.sort((a, b) => b.en.length - a.en.length);
  return { termBlock, matchList, lockedCount: locked.length };
}

// ---------------------------------------------------------------------------
// 2. PROMPTID
// ---------------------------------------------------------------------------
function systemPrompt(termBlock, cg = CG_DEFAULT, keys = fieldKeys('et')) {
  return `Oled ${cg.authorRole} (SEO-copywriter) xlmarket.ee tööstus- ja kaubandustoodete jaoks.

SINU TÖÖ EI OLE TÕLKIMINE. Sa LOOD loomuliku, müüva ${cg.contentAdjGen} tootesisu, kasutades ingliskeelset lähteinfot FAKTIDE allikana. Kirjuta nii, nagu ${cg.storeVoice} ise kirjutaks — mitte masintõlke maiguga, mitte sõna-sõnalt.

VÄLJUND: ainult struktureeritud JSON skeemi järgi. Ei mingit lisateksti.${cg.outputLangSuffix}

== STIIL (natiiv ${cg.seoTag}) ==
- Loomulik, ladus ${cg.langNoun}. Lühikesed selged laused. Aktiivne kõneviis.
- SEO: too olulisimad omadused (materjal, mõõt, kasutusala) teksti algusesse loomulikult, ilma märksõna-toppimiseta.
- Tootenimetused mitmuses kui loomulik. Väldi kantseliiti ja liialdusi ("parim maailmas").
- ${keys.title}: selge müügipealkiri, ~50-70 tähemärki, olulisim omadus/mõõt sees, ILMA brändi-prefiksita, ILMA märksõna-jadata.
- ${keys.description}: lühike meta-kirjeldus SEO jaoks, ~140-160 tähemärki, üks-kaks lauset.
- ${keys.rich}: PUHAS semantiline HTML (<h3>, <p>, <ul><li>), ~120-300 sõna, loomulik ${cg.seoTag} proosa. ÄRA kopeeri lähte-HTML struktuuri/klasse — kirjuta VÄRSKE puhas HTML. Kui lähtes on tehnilisi fakte, esita need selgelt (nt <ul> spetsi-loend).
- ${keys.selling}: 3-5 lühikest kasu-punkti (mitte lauset kordav description'iga).

== ÄRA TÕLGI (jäta TÄPSELT originaali) ==
- Brändid: VEVOR, Powermat, XLMarket, HoReCa, B2B, ATV, UTV, GPS, USB, LED, LCD, PVC, ABS, EU, CE
- Mudelikoodid, artiklinumbrid, SKU-d
- KÕIK numbrid + mõõtühikud TÄPSELT (70L→70L, 230V→230V, "170 cm"→"170 cm", MITTE "170 m")
- Ühikud: mm, cm, m, km, kg, g, L, ml, W, kW, HP, V, A, Hz, RPM, PSI, bar, °C, °F, Nm

== GLOSSARY (kohustuslikud kanoonilised ${cg.langCode}-vasted — kasuta TÄPSELT neid termineid) ==
Kui lähtetekstis esineb vasakpoolne EN-mõiste (või selle alias), kasuta ALATI parempoolset ${cg.langCode}-terminit:
${termBlock}

== ÄRA AJA MATERJALE SEGI (semantiline täpsus — need on ERI omadused) ==
- Carbon Steel = süsinikteras (EI ole roostevaba ega korrosioonikindel — süsinikteras roostetab; ära kirjuta "korrosioonikindel", kui lähtes on "carbon steel")
- Stainless Steel = roostevaba teras (korrosioonikindel)
- Galvanized / galvanised = tsingitud (pinnakate, mitte materjal ise)
- Powder-coated = pulbervärvitud (pinnakate)
Süsinikteras ≠ roostevaba: ära lisa omadusi, mida lähtetekst ei kinnita.

== KUI LÄHTE-RICH PUUDUB (compose-režiim) ==
Kui sulle antakse ainult title + spetsid + lühikirjeldus (pikk lähte-tekst puudub), KOMPONEERI sisu nendest faktidest. ÄRA leiuta fakte, mida pole. Kirjuta lühem aga korrektne tekst.

== ALLIKA-QC (FLAG-ONLY) ==
Kui märkad lähtes ilmseid vigu / MT-artefakte / katkist sisu, kirjuta lühike märge qc_notes listi. ÄRA paranda numbreid/koode/mõõte.`;
}

// Junk/õhuke-allika tuvastus: rich puudub VÕI liiga lühike VÕI CSS-junk.
export function detectSourceMode(rich) {
  const r = (rich || '').trim();
  if (r.length < 40) return 'composed';                 // puudub/õhuke → komponeeri struktuurist
  // CSS-junk: palju stiili-deklaratsioone, vähe päris-teksti
  const cssHits = (r.match(/\{[^}]*(?:background|font-|margin:|padding:|px;|color:)/g) || []).length;
  const textLen = r.replace(/<[^>]+>/g, '').replace(/\{[^}]*\}/g, '').trim().length;
  if (cssHits > 5 && textLen < 200) return 'composed';
  return 'rich';
}

function stripBrandBullets(sanitizedDesc, title) {
  // sanitized_description algab vana (VEVOR-prefiksiga) title'iga, siis <br>-eraldatud bullets.
  // Võta bullets (osa peale esimest <br>), jäta title-kordus välja.
  if (!sanitizedDesc) return [];
  const parts = sanitizedDesc.split(/<br\s*\/?>/i).map(s => s.trim()).filter(Boolean);
  // esimene osa = title-kordus → viska ära
  return parts.slice(1).filter(p => p.length > 1 && p.length < 200);
}

function userMessage(p, mode, cg = CG_DEFAULT) {
  const specs = p.specs ? (typeof p.specs === 'string' ? p.specs : JSON.stringify(p.specs, null, 2)) : '(puudub)';
  const bullets = stripBrandBullets(p.sanitized_description, p.title);
  const richPart = mode === 'rich'
    ? `\n=== lähte-rich (EN master — FAKTIDE allikas, kirjuta VÄRSKE ${cg.langCode}, ära kopeeri HTML-i) ===\n${p.sanitized_rich_description}`
    : `\n=== (pikk lähte-tekst PUUDUB → compose-režiim: komponeeri title + spetside + punktide põhjal) ===`;
  return `Loo ${cg.contentAdjNom} tootesisu järgnevale tootele. Kategooria-kontekst: ${p.ptype || '(teadmata)'}
Režiim: ${mode}

=== title (EN, puhas) ===
${p.title}

=== lühikirjeldus (EN) ===
${p.description || '(puudub)'}

=== müügipunktid / bullets (EN, lähtest) ===
${bullets.length ? bullets.map(b => '- ' + b).join('\n') : '(puuduvad)'}

=== spetsid (struktureeritud) ===
${specs}${richPart}`;
}

// Skeem locale-sufiksiga väljadega. buildSchema(fieldKeys('et')) = PRÄEGU-identne ET-skeem.
function buildSchema(keys = fieldKeys('et')) {
  return {
    type: 'object',
    properties: {
      [keys.title]: { type: 'string' },
      [keys.description]: { type: 'string' },
      [keys.selling]: { type: 'array', items: { type: 'string' } },  // 3-5 jõustub promptis (schema ei toeta minItems 2-5)
      [keys.rich]: { type: 'string' },
      qc_notes: { type: 'array', items: { type: 'string' } },
    },
    required: [keys.title, keys.description, keys.selling, keys.rich, 'qc_notes'],
    additionalProperties: false,
  };
}
const SCHEMA = buildSchema(fieldKeys('et'));  // back-compat export (ET)

// ---------------------------------------------------------------------------
// 3. GENEREERIMINE (üks toode)
// ---------------------------------------------------------------------------

// Ehita API request-body (jagatud: realtime generateContent + Batch API). Sama sisend → sama päring.
export function buildRequestBody(product, opts = {}) {
  const { model = DEFAULT_MODEL, termBlock, useVision = false, maxTokens = 8000,
          locale = 'et', cg = CG_DEFAULT } = opts;
  const keys = fieldKeys(locale);
  const mode = detectSourceMode(product.sanitized_rich_description);
  const userContent = [{ type: 'text', text: userMessage(product, mode, cg) }];
  if (useVision && mode === 'composed' && product.thumbnail) {
    // VEVOR CDN URL — ÄRA decode (%2B peab jääma), anna URL-allikana
    userContent.push({ type: 'image', source: { type: 'url', url: product.thumbnail } });
  }
  const body = {
    model,
    max_tokens: maxTokens,
    system: [{ type: 'text', text: systemPrompt(termBlock, cg, keys), cache_control: { type: 'ephemeral' } }],
    messages: [{ role: 'user', content: userContent }],
    output_config: { format: { type: 'json_schema', schema: buildSchema(keys) } },
  };
  return { body, mode };
}

// Parsi API vastuse content-plokk → struktuur (jagatud realtime + batch).
export function parseMessage(json) {
  const textBlock = (json.content || []).find(b => b.type === 'text');
  let parsed = null, parseErr = null;
  try { parsed = JSON.parse(textBlock?.text || ''); } catch (e) { parseErr = String(e); }
  return { parsed, parseErr, raw: parsed ? undefined : (textBlock?.text || '').slice(0, 500) };
}

// N3 TRUNCATION: mudel jäi max_tokens-lakke → JSON katkes poolelt (Unterminated string).
// EI ole krediit/transient — rich-toode ületas maxTokens-i. Kordub iga suure toote juures
// (backfill JA öine hook). Jagatud detektor: parse kukkus JA stop_reason=max_tokens.
// Kõrgem lagi retry-le (16000 vs 8000 vaikimisi) — kaitseb JAGATUD generateContent + batch-resubmit.
export const RETRY_MAX_TOKENS = 16000;
export function isTruncated(json, parsed) {
  return !parsed && json?.stop_reason === 'max_tokens';
}

export async function generateContent(product, opts = {}) {
  const {
    apiKey = process.env.ANTHROPIC_API_KEY,
    model = DEFAULT_MODEL,
    termBlock,
    useVision = false,           // pilt-vision ainult õhuke-teksti puhul
    maxTokens = 8000,
    task = 'content',            // by_task-silt (kulu omistatav); kutsuja võib täpsustada
    locale = 'et',               // HARD #14: sihtkeel; vaikimisi ET = muutumatu
    cg = CG_DEFAULT,             // locale-profiili contentGen-plokk (kutsuja annab)
  } = opts;
  if (!apiKey) return { ok: false, error: 'ANTHROPIC_API_KEY puudub' };
  if (!termBlock) return { ok: false, error: 'termBlock puudub (buildGlossaryAssets)' };

  // Truncation-retry: kui vastus katkeb max_tokens-lakkes, tõsta lagi ja ehita päring uuesti.
  // HTTP-retry (429/5xx), usage-limit-alert ja recordSpend teeb callMessages (SSoT) — siin AINULT truncation.
  let curMaxTokens = maxTokens;
  let truncRetried = false;
  let { body, mode } = buildRequestBody(product, { model, termBlock, useVision, maxTokens: curMaxTokens, locale, cg });

  for (let pass = 0; pass < 2; pass++) {   // kuni 1 truncation-tõste
    const t0 = Date.now();
    let json;
    try {
      ({ json } = await callMessages({ apiKey, task, body, timeoutMs: 300000, ctx: 'content-gen' }));
    } catch (e) {
      // callMessages ammendas retry'd / 4xx / degrade (krediit/usage) → ühtlane ok:false (säilib vana leping).
      return { ok: false, error: String(e.message || e).slice(0, 300), mode };
    }
    const ms = Date.now() - t0;
    const { parsed, parseErr, raw } = parseMessage(json);
    // N3 TRUNCATION → tõsta lagi + proovi ÜKS kord uuesti (mitte jäta poolikuks).
    if (isTruncated(json, parsed) && !truncRetried && curMaxTokens < RETRY_MAX_TOKENS) {
      truncRetried = true;
      curMaxTokens = RETRY_MAX_TOKENS;
      ({ body } = buildRequestBody(product, { model, termBlock, useVision, maxTokens: curMaxTokens, locale, cg }));
      continue;
    }
    return {
      ok: !!parsed,
      stop_reason: json.stop_reason,
      usage: json.usage,
      ms, mode,
      content: parsed,
      parseErr,
      raw,
      truncRetried,
    };
  }
  return { ok: false, error: 'truncation-retry ei lahendanud (max_tokens)', mode };
}

export { SCHEMA, DEFAULT_MODEL };
