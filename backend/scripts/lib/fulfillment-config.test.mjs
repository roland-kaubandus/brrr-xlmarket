/**
 * fulfillment-config.test.mjs — TARNEVIISIDE SSoT andme + lõike-loogika testid (moodul 0).
 *   Jooks: node backend/scripts/lib/fulfillment-config.test.mjs
 *   VÕRGUTA, STATE'ita. Loeb config/fulfillment.yaml otse (sama SSoT, mida loader loeb).
 *
 * KESKNE INVARIANT (HARD RULE #6 + moodul 6): korvi fulfillment_model-hulk → lubatud viisid =
 *   AKTIIVNE viis, mis toetab KÕIKI korvi mudeleid (hulga LÕIGE). Dropship (VEVOR) korv →
 *   AINULT kuller (pakiautomaat EI tohi avaneda dropship'ile). Guard kaitseb yaml-regressiooni:
 *   kui keegi muudab fulfillment_models'e valesti, kassa pakub vale viisi → see test kukub.
 */
import assert from "node:assert";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import yaml from "js-yaml";

const __dir = dirname(fileURLToPath(import.meta.url));
const YAML_PATH = resolve(__dir, "../../../config/fulfillment.yaml");

let pass = 0, fail = 0;
function t(name, fn) {
  try { fn(); pass++; console.log(`  ✅ ${name}`); }
  catch (e) { fail++; console.log(`  ❌ ${name}\n       ${e && e.message || e}`); }
}

// --- Loader-peegeldus (sama loogika kui fulfillment-config.ts coerce + allowedMethodsForModes) ---
const VALID_MODES = new Set(["courier", "parcel_machine", "pickup"]);
function coerce(key, raw) {
  if (!raw || typeof raw !== "object") return null;
  const mode = String(raw.mode || "").trim().toLowerCase();
  if (!VALID_MODES.has(mode)) return null;
  const models = Array.isArray(raw.fulfillment_models)
    ? raw.fulfillment_models.map((m) => String(m).trim().toLowerCase()).filter(Boolean) : [];
  if (!models.length) return null;
  return { key, mode, fulfillment_models: models, active: raw.active !== false,
    needs_parcel_terminal: raw.needs_parcel_terminal === true, option_key: String(raw.option_key || key) };
}
function loadMethods() {
  const doc = yaml.load(readFileSync(YAML_PATH, "utf8")) || {};
  assert.ok(doc.methods && typeof doc.methods === "object", "methods-plokk puudub yaml-is");
  return Object.keys(doc.methods).map((k) => coerce(k, doc.methods[k])).filter(Boolean);
}
function allowedForModes(methods, modes) {
  if (!modes || modes.size === 0) return [];
  const wanted = [...modes];
  return methods.filter((m) => m.active && wanted.every((x) => m.fulfillment_models.includes(x)));
}

console.log("fulfillment-config testid:");
const methods = loadMethods();

t("yaml sisaldab vähemalt kulleri-viisi", () => {
  assert.ok(methods.find((m) => m.key === "kuller"), "kuller puudub");
});

t("kuller on AKTIIVNE + courier-mode + toetab dropship'i", () => {
  const k = methods.find((m) => m.key === "kuller");
  assert.strictEqual(k.active, true);
  assert.strictEqual(k.mode, "courier");
  assert.ok(k.fulfillment_models.includes("dropship"), "kuller peab toetama dropship'i (VEVOR otse-tarne)");
});

t("pakiautomaadid EI toeta dropship'i (ainult stock) — VEVOR ei lähe pakiautomaati", () => {
  for (const m of methods.filter((x) => x.mode === "parcel_machine")) {
    assert.ok(!m.fulfillment_models.includes("dropship"),
      `${m.key} EI tohi toetada dropship'i (VEVOR käsitsi-kinnitus: ainult kuller)`);
    assert.strictEqual(m.needs_parcel_terminal, true, `${m.key} vajab parcel_terminal lippu`);
  }
});

// --- KESKNE: dropship-korv → AINULT kuller (ohutu vaikimisi) ---
t("dropship-korv (VEVOR) → lubatud AINULT kuller", () => {
  const allowed = allowedForModes(methods, new Set(["dropship"]));
  const keys = allowed.map((m) => m.key).sort();
  assert.deepStrictEqual(keys, ["kuller"], `oodati [kuller], sain [${keys}]`);
});

t("segakorv {dropship,stock} → lõige = AINULT kuller (mõlemat toetab ainult kuller)", () => {
  const allowed = allowedForModes(methods, new Set(["dropship", "stock"]));
  const keys = allowed.map((m) => m.key).sort();
  assert.deepStrictEqual(keys, ["kuller"], `oodati [kuller], sain [${keys}]`);
});

t("tühi korv-hulk → [] (ohutu vaikimisi, EI paku juhuslikku viisi)", () => {
  assert.deepStrictEqual(allowedForModes(methods, new Set()), []);
});

t("stock-korv → kuller sisaldub (oma ladu saab ka kulleriga)", () => {
  const allowed = allowedForModes(methods, new Set(["stock"]));
  assert.ok(allowed.find((m) => m.key === "kuller"), "stock-korv peaks lubama vähemalt kulleri");
});

t("iga viis deklareerib vähemalt ühe fulfillment_model'i (coerce-värav)", () => {
  for (const m of methods) assert.ok(m.fulfillment_models.length > 0, `${m.key} ilma mudelita`);
});

console.log(`\n${fail === 0 ? "✅ KÕIK LÄBIS" : "❌ KUKKUS"}: ${pass} pass / ${fail} fail`);
process.exit(fail === 0 ? 0 : 1);
