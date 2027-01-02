// ─────────────────────────────────────────────────────────────────────────────
// SSoT: lokaliseeritud toote-handle generaator
// HARD RULE #14 — keel = profiil-fail (config/locales/<loc>.json), 0 koodi uue keele jaoks.
// HARD RULE #5 — üks transform, kaks kutsujat (backfill + öine hook).
//
// Handle = <slugify(translit(puhas-pealkiri, locale))>-<slugify(sku)>
//   - allikas = PUHAS pealkiri (title_et / title_en_clean / title_ru), MITTE toores VEVOR.
//   - RU (ja iga mitte-ladina keel): kirillitsa → translit ladina profiili `translit`-tabelist.
//   - SKU lõpus = stabiilne võti (pealkiri võib muutuda, SKU ei) + globaalne unikaalsus.
//   - slugify peab LANGEMA KOKKU import-vevor-feed.mjs makeHandle slugify'ga (sama vorm).
// ─────────────────────────────────────────────────────────────────────────────
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const LOCALES_DIR = path.join(__dirname, "..", "..", "config", "locales");

const MAX_HANDLE_LEN = 128; // isSafeHandleToken lävi (storefront/lib/filter-safe.ts)

// translit-tabel laetakse profiilist (config/locales/<loc>.json `.translit`), kui olemas.
// Ladina keeltel (et/en) tabelit POLE → translit = no-op (tagastab sisendi).
const _translitCache = {};
function loadTranslit(locale) {
  if (locale in _translitCache) return _translitCache[locale];
  let table = null;
  try {
    const p = path.join(LOCALES_DIR, `${locale}.json`);
    if (fs.existsSync(p)) {
      const prof = JSON.parse(fs.readFileSync(p, "utf8"));
      if (prof && prof.translit && typeof prof.translit === "object") table = prof.translit;
    }
  } catch {
    table = null; // profiil puudub/vigane → no-op translit
  }
  _translitCache[locale] = table;
  return table;
}

/** Deterministlik translit: iga märk (väiketäheks) → tabeli väärtus; tundmatu jääb (slugify pühib). */
export function transliterate(str, locale) {
  const table = loadTranslit(locale);
  if (!table) return String(str ?? "");
  let out = "";
  for (const ch of String(str ?? "")) {
    const lower = ch.toLowerCase();
    out += lower in table ? table[lower] : ch;
  }
  return out;
}

/** SAMA slugify mis makeHandle (import-vevor-feed.mjs) — peab kokku langema. */
export function slugify(str, maxLen = 70) {
  return String(str ?? "product")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^-|-$/g, "")
    .substring(0, maxLen);
}

function slugifySku(sku) {
  return String(sku ?? "product")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^-|-$/g, "");
}

/**
 * Lokaliseeritud handle ühe toote ühe keele jaoks.
 * @returns string handle VÕI null (kui pealkiri tühi / translit ei anna ühtegi ascii-märki /
 *          tulem liiga pikk → KÕIK null = "ära salvesta", hook jätab vahele fail-loud asemel).
 */
export function localizedHandle(title, sku, locale) {
  if (title == null || !String(title).trim()) return null;
  const translitted = transliterate(title, locale);
  const base = slugify(translitted, 70);
  if (!base) return null; // mitte-ladina ilma translitita → ainult-SKU handle, EI loo
  const cleanSku = slugifySku(sku);
  const handle = (base + "-" + cleanSku).replace(/-{2,}/g, "-").replace(/^-|-$/g, "");
  if (!handle || handle.length > MAX_HANDLE_LEN) return null;
  return handle;
}

export { MAX_HANDLE_LEN };
