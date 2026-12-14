/**
 * spend-guard.mjs — ÜKS SSoT: workspace USAGE-LIMIT tuvastus (1b) + kumulatiivse kulu
 * 80%-hoiatus (1a) + Telegram. (Tarmo DIRECTIVE 2026-10-08 punkt 1 — "eilne pimeala".)
 *
 * TÄIENDAB credit-guard.mjs-i, EI asenda:
 *   - credit-guard.isCreditError  → krediit-BALANCE maas ("credit balance too low", HTTP 402).
 *   - spend-guard.isUsageLimitError → workspace/org SPEND-CAP täis ("specified workspace API
 *       usage limits ... regain access on ...", HTTP 400 / 429 tier). ERINEV asi.
 *
 * MIKS (pimeala, 2026-10-07): LAINE 2 backfill tabas `API 400: "You have reached your specified
 *   workspace API usage limits. You will regain access on 2026-11-01 at 00:00 UTC."` — MEIE kulu oli
 *   ainult $5.39, cap oli MUJALT (EU Motors jagab sama workspace'i) täis. Alerti EI tulnud → töö suri
 *   vaikselt. See moodul teeb 2 asja, mida eile polnud:
 *     (1b) KOHE Telegram, kui API tagastab usage-limit vea (react — tõestatud blokeerija).
 *     (1a) Telegram, kui workspace'i TEGELIK kuu-kulu (Anthropic Admin cost_report API) jõuab 80%
 *          seatud XLM_SPEND_LIMIT_USD-st (= konsooli workspace'i piir). checkWorkspaceSpendAlert().
 *
 * ⚠️ MIKS ADMIN API (parandus 2026-10-08, DIRECTIVE id=1f0a): lokaalne per-kutse-tracker (recordSpend)
 *   näeb AINULT MEIE kulu (selle võtmega) — nt $6.26 — aga workspace'i TEGELIK kuu-kulu võib olla $300
 *   (EU Motors jagab sama workspace'i). Local-only 80% EI käivituks KUNAGI enne konsooli blokki → ohtlik
 *   vale-kindlus. AUTORITEETNE allikas = Admin cost_report API (ANTHROPIC_ADMIN_KEY .env.xlmarket-is).
 *   Admin-key puudub / API maas → Telegram ütleb ÜKS KORD/kuu "kulu-jälgimine osaline" (EI näita vaikselt 3%).
 *   recordSpend jääb AINULT per-projekt raporti jaoks (ei käivita enam 80%-alertit).
 *
 * HARD RULE #5: üks transform, kõik kutsujad jagavad. HARD RULE #6: masin ise, fail-loud + nähtav.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const NOTIFY = path.join(HERE, "notify-telegram.sh");
const LEDGER_DIR = process.env.XLM_SPEND_LEDGER_DIR || "/opt/eumotors-tasks/reports";
// XLM_SPEND_LIMIT_USD = konsooli workspace'i piir $ (Tarmo kinnitab; DIRECTIVE p3). Autoriteetne 80%-värav
// (checkWorkspaceSpendAlert) võrdleb selle vastu workspace'i TEGELIKKU kulu (Admin API), MITTE local-trackeri.
const LIMIT_USD = Number(process.env.XLM_SPEND_LIMIT_USD || 0);
const THRESHOLD = Number(process.env.XLM_SPEND_ALERT_FRAC || 0.8);

// Admin API võti eraldi xlmarketi env-failis (Tarmo kleebib ise; org-wide saladus → jagatud .env-ist eraldi).
const XLM_ENV_FILE = process.env.XLM_ENV_FILE || "/opt/eumotors-tasks/.env.xlmarket";
/** xlmEnv — loe võti process.env-ist, fallback .env.xlmarket failist (toimib ka ilma faili source'imata). */
function xlmEnv(key) {
  if (process.env[key] && String(process.env[key]).trim()) return String(process.env[key]).trim();
  try {
    const txt = fs.readFileSync(XLM_ENV_FILE, "utf8");
    // NB: [ \t] (horisontaalne) — MITTE \s, mis haaraks reavahetuse ja loeks järgmise rea väärtuseks.
    const m = txt.match(new RegExp(`^[ \\t]*${key}[ \\t]*=[ \\t]*([^\\n]*?)[ \\t]*$`, "m"));
    if (m) return m[1].replace(/^["']|["']$/g, "").trim();
  } catch { /* faili pole → "" */ }
  return "";
}
/** resolveAdminKey — ANTHROPIC_ADMIN_KEY (sk-ant-admin…) env-ist või .env.xlmarket-ist; puudub → "". */
export const resolveAdminKey = () => xlmEnv("ANTHROPIC_ADMIN_KEY");
/** resolveLimit — XLM_SPEND_LIMIT_USD dünaamiliselt (process.env → .env.xlmarket → moodul-const). */
function resolveLimit() { return Number(xlmEnv("XLM_SPEND_LIMIT_USD") || LIMIT_USD || 0); }

// hinnad $/1M (in,out); cache_read = in×0.1, cache_write = in×1.25 (claude-api skill, 2026-06-24).
const PRICE = {
  "claude-opus-4-8": { in: 5, out: 25 },
  "claude-opus-4-7": { in: 5, out: 25 },
  "claude-sonnet-5": { in: 3, out: 15 },
  "claude-sonnet-4-6": { in: 3, out: 15 },
  "claude-fable-5": { in: 10, out: 50 },
  "claude-haiku-4-5": { in: 1, out: 5 },
};

/** cost — USD ühe kutse usage-objektist (cache-väljad arvesse). */
export function cost(model, usage) {
  if (!usage) return 0;
  // Normaliseeri kuupäeva-suffiksiga mudeli-id (nt "claude-haiku-4-5-20251001" → "claude-haiku-4-5"),
  // muidu PRICE-miss → cost $0 → kulu jääb task-sildil omistamata (Faas 2 eesmärk: 100% omistatav).
  const key = String(model || "").replace(/-\d{8}$/, "");
  const p = PRICE[key] || { in: 0, out: 0 };
  const inTok = (usage.input_tokens || 0)
    + (usage.cache_read_input_tokens || 0) * 0.1
    + (usage.cache_creation_input_tokens || 0) * 1.25;
  return (inTok * p.in + (usage.output_tokens || 0) * p.out) / 1e6;
}

/**
 * isUsageLimitError — kas viga on workspace/org SPEND-CAP (mitte transientne per-minute rate-limit).
 *   Matchib: eilse 400 ("specified workspace API usage limits", "regain access on"), org/spend-limiidi
 *   variandid, 429 tier ("usage tier"/"upgrade your usage"). EI matchi "per-minute rate limit"
 *   (transient — makeCaller retry'b selle; alerti pole vaja).
 */
export function isUsageLimitError(err) {
  const s = String(err && err.message ? err.message : err || "");
  if (/per[- ]?minute|per[- ]?second|requests? per/i.test(s)) return false; // transient — ei alerti
  return /workspace API usage limit|specified[^.]{0,40}usage limit|usage limits\b|regain access on|spend limit|organization'?s?[^.]{0,40}(usage|spend) limit|exceeded[^.]{0,40}(usage|spend|monthly|daily) limit|usage tier|upgrade your usage/i.test(s);
}

/** sendTelegram — fire-and-forget läbi notify-telegram.sh (jagatud saatja; puuduv võti → vaikne skip). */
export function sendTelegram(msg) {
  try {
    execFileSync("bash", [NOTIFY, msg], { stdio: "ignore", timeout: 20000 });
    return true;
  } catch {
    return false; // notify-telegram ise ei kukuta kutsujat; siin ka mitte (fail-loud on logis)
  }
}

// 1b dedup: üks alert protsessi kohta (väldib 18k×retry spämmi).
let _usageAlerted = false;
/**
 * alertUsageLimit — KOHE Telegram, kui API tagastab usage-limit vea. Üks kord protsessi kohta.
 * @returns {boolean} kas alert saadeti (false = juba saadetud / võti puudub)
 */
export function alertUsageLimit(err, { ctx = "", force = false } = {}) {
  if (_usageAlerted && !force) return false;
  _usageAlerted = true;
  const detail = String(err && err.message ? err.message : err || "").slice(0, 300);
  const msg = `🔴 XLM API USAGE-LIMIT tabatud${ctx ? ` (${ctx})` : ""} ${new Date().toISOString()}
Workspace spend-cap täis VÕI tier-limiit — LLM-sammud blokeeritud.
Viga: ${detail}
NB: jagatud workspace → cap võis täituda MUJALT (EU Motors). Vt DIRECTIVE p6 (eraldi workspace).
Laoseis/hind/reindeks JÄTKUB (degrade); LLM-sisu ootab cap-i vabanemist.`;
  sendTelegram(msg);
  return true;
}

// Krediit-balance dedup: üks alert protsessi kohta (18k×retry spämmi vastu) + üks PÄEVAS risti-protsessi
//   (öine pipeline = mitu eraldi LLM-protsessi [4]/[6]/[6.5] → muidu 3 Telegrami öös; "esimesel veal" = 1/päev).
let _creditAlerted = false;
/**
 * alertCreditLow — KOHE Telegram, kui API tagastab krediit-balance-maas vea ("credit balance too low").
 *   ERINEB alertUsageLimit'ist (= workspace spend-cap/tier). Dedup: 1×/protsess JA 1×/päev (state-fail).
 *   Tarmo 2026-12-14: krediit-balance maas = esimesel veal hoiata (Anthropic API EI anna $-jääki →
 *   tuvastus on binaarne "credit balance too low"; $-lävi pole võimalik ilma balance-endpointita).
 * @returns {boolean} kas alert saadeti (false = juba saadetud täna / võti puudub)
 */
export function alertCreditLow(err, { ctx = "", force = false } = {}) {
  if (_creditAlerted && !force) return false;
  const dayKey = new Date().toISOString().slice(0, 10); // YYYY-MM-DD UTC
  const mk = monthKey();
  const st = readState(mk);
  if (st.creditAlertDate === dayKey && !force) { _creditAlerted = true; return false; } // juba täna hoiatatud
  _creditAlerted = true;
  st.creditAlertDate = dayKey;
  writeState(st);
  const detail = String(err && err.message ? err.message : err || "").slice(0, 300);
  const msg = `🔴 XLM KREDIIT-BALANCE MAAS${ctx ? ` (${ctx})` : ""} ${new Date().toISOString()}
Ettemakstud krediit tühi ("credit balance too low") — LLM-sammud degrade'vad (laoseis/hind/reindeks JÄTKUB).
Auto-reload peaks täitma; kui ei → lisa krediit console.anthropic.com (Plans & Billing).
Viga: ${detail}
NB: jagatud org-krediit → võis tühjeneda MUJALT (EU Motors). $-jääki API ei anna; see on esimese-vea hoiatus.`;
  sendTelegram(msg);
  return true;
}

// 1a dedup state (kuu kohta üks 80%-alert).
function monthKey(d = new Date()) {
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}
function statePath(mk) {
  return path.join(LEDGER_DIR, `spend-${mk}.state.json`);
}
function readState(mk) {
  try { return JSON.parse(fs.readFileSync(statePath(mk), "utf8")); }
  catch { return { month: mk, total_usd: 0, calls: 0, by_model: {}, alerted80: false }; }
}
function writeState(st) {
  try { fs.writeFileSync(statePath(st.month), JSON.stringify(st)); } catch { /* best-effort */ }
}

/**
 * recordSpend — lisa ühe kutse kulu kuu-liidrisse (AINULT per-projekt raport, EI alerti).
 *   SÜNKROONNE read-modify-write (Node üheahelaline → protsessi-sisene RMW atomaarne; pipeline-sammud
 *   on eraldi protsessid, jooksevad järjest → ka risti ohutu).
 *   @param {boolean} [batch=false] Batch API kutse → −50% hind (Fix 4). content-batch.retrieveResults
 *     seab selle automaatselt kõigile Batch-tulemustele; sünkroonsed kutsed jätavad vaikimisi false.
 *   @param {string} [task=""] vaba silt (nt "enmaster", "enmaster:review") → KUMULATIIVNE kulu+kutse-arv
 *     ühe taski kohta (by_task). JÄLGITAVUS (Tarmo 2026-11-19): ilma selleta näeb liider ainult kuu-summat
 *     ($346 = KÕIK tööd) → üksikjooksu kulu ($170–235 prognoos) EI ole eristatav. AGREGAAT (usd+calls),
 *     MITTE per-kutse/timestamp-logi (sama disain kui by_model). Tühi silt → ei liideta (tagasiühild;
 *     content-batch.retrieveResults annab selle edasi, kui kutsuja ctx-i seadis).
 *   ⚠️ 80%-alert EI tule SIIT (parandus 2026-10-08): local näeb vaid MEIE kulu (nt $6.26), aga
 *     workspace'i cap täitub jagatult → vale-kindlus. Autoriteetne 80%-värav = checkWorkspaceSpendAlert.
 * @returns {{total:number, usd:number}}
 */
export function recordSpend({ model, usage, batch = false, task = "" } = {}) {
  const usd = cost(model, usage) * (batch ? 0.5 : 1); // Batch API = −50% (Fix 4, Tarmo 2026-10-14)
  const mk = monthKey();
  const st = readState(mk);
  st.total_usd = (st.total_usd || 0) + usd;
  st.calls = (st.calls || 0) + 1;
  st.by_model[model] = +(((st.by_model[model] || 0) + usd).toFixed(6));
  if (task) { // per-task AGREGAAT (usd+calls+by_model) — üksikjooksu kulu eristatav (jälgitavus)
    if (!st.by_task) st.by_task = {};
    const t = st.by_task[task] || { usd: 0, calls: 0, by_model: {} };
    t.usd = +((t.usd + usd).toFixed(6));
    t.calls += 1;
    t.by_model[model] = +(((t.by_model[model] || 0) + usd).toFixed(6));
    st.by_task[task] = t;
  }
  st.updated = new Date().toISOString();
  writeState(st);
  return { total: st.total_usd, usd };
}

/**
 * fetchWorkspaceCostUSD — workspace'i (või kogu org) TEGELIK kuu-kulu Anthropic Admin cost_report API-st.
 *   ⚠️ `amount` on SENTIDES (decimal string, nt "123.45" = $1.2345) → USD = amount/100. Summeerib kõik
 *     bucketid + resultid. XLM_WORKSPACE_ID seatud → group_by=workspace_id + filter; muidu kogu org summa
 *     (ohutu ülemhinnang — fire earlier, ei jäta vaikselt vahele). Pagineerib has_more/next_page kaudu.
 * @returns {Promise<{ok:boolean, usd?:number, reason?:string, month?:string, scope?:string}>}
 */
export async function fetchWorkspaceCostUSD({ adminKey = resolveAdminKey(), month = monthKey(), workspaceId = "", timeoutMs = 20000, fetchImpl = fetch } = {}) {
  if (!adminKey) return { ok: false, reason: "ANTHROPIC_ADMIN_KEY puudub" };
  const [y, m] = month.split("-");
  const startISO = `${y}-${m}-01T00:00:00Z`;
  let total = 0, page = null, pages = 0;
  try {
    do {
      const u = new URL("https://api.anthropic.com/v1/organizations/cost_report");
      u.searchParams.set("starting_at", startISO);
      u.searchParams.set("bucket_width", "1d");
      u.searchParams.set("limit", "31");
      if (workspaceId) u.searchParams.append("group_by[]", "workspace_id");
      if (page) u.searchParams.set("page", page);
      const ctrl = new AbortController();
      const to = setTimeout(() => ctrl.abort(), timeoutMs);
      let r, body;
      try {
        r = await fetchImpl(u, { headers: { "x-api-key": adminKey, "anthropic-version": "2023-06-01" }, signal: ctrl.signal });
        body = await r.text();
      } finally { clearTimeout(to); }
      if (!r.ok) return { ok: false, reason: `HTTP ${r.status}: ${String(body).slice(0, 160)}` };
      const j = JSON.parse(body);
      for (const bucket of j.data || []) {
        for (const item of bucket.results || []) {
          if (workspaceId && item.workspace_id !== workspaceId) continue;
          total += parseFloat(item.amount || "0") / 100; // sendid → USD
        }
      }
      page = j.has_more ? j.next_page : null;
    } while (page && ++pages < 12);
    return { ok: true, usd: +total.toFixed(4), month, scope: workspaceId ? `workspace ${workspaceId}` : "kogu org" };
  } catch (e) {
    const kind = e && e.name === "AbortError" ? "timeout" : "network";
    return { ok: false, reason: `${kind}: ${String((e && e.message) || e).slice(0, 80)}` };
  }
}

/**
 * listWorkspaces — org workspace'id + nimed (Admin /v1/organizations/workspaces). --list + nime-lahendus.
 * @returns {Promise<{ok:boolean, workspaces?:Array<{id,name,archived}>, reason?:string}>}
 */
export async function listWorkspaces({ adminKey = resolveAdminKey(), fetchImpl = fetch, timeoutMs = 15000 } = {}) {
  if (!adminKey) return { ok: false, reason: "ANTHROPIC_ADMIN_KEY puudub" };
  try {
    const u = new URL("https://api.anthropic.com/v1/organizations/workspaces");
    u.searchParams.set("limit", "100");
    const ctrl = new AbortController();
    const to = setTimeout(() => ctrl.abort(), timeoutMs);
    let r, body;
    try {
      r = await fetchImpl(u, { headers: { "x-api-key": adminKey, "anthropic-version": "2023-06-01" }, signal: ctrl.signal });
      body = await r.text();
    } finally { clearTimeout(to); }
    if (!r.ok) return { ok: false, reason: `HTTP ${r.status}: ${String(body).slice(0, 120)}` };
    const j = JSON.parse(body);
    return { ok: true, workspaces: (j.data || []).map((w) => ({ id: w.id, name: w.name, archived: !!w.archived_at })) };
  } catch (e) {
    const kind = e && e.name === "AbortError" ? "timeout" : "network";
    return { ok: false, reason: `${kind}: ${String((e && e.message) || e).slice(0, 80)}` };
  }
}

/**
 * resolveWorkspaceId — nimi-või-id → RAW workspace_id. "" → "" (skoopi pole, kogu org). `wrkspc_…` → tagasi
 *   muutmata. Muidu loeb nime (nt "xlmarket.ee") workspace-listist (HARD RULE #6: Tarmo kirjutab nime, mitte id-d).
 * @returns {Promise<{id:string, name?:string, error?:string}>}
 */
export async function resolveWorkspaceId({ adminKey = resolveAdminKey(), nameOrId = xlmEnv("XLM_WORKSPACE_ID"), fetchImpl = fetch } = {}) {
  if (!nameOrId) return { id: "" };
  if (/^wrkspc_/i.test(nameOrId)) return { id: nameOrId };
  const r = await listWorkspaces({ adminKey, fetchImpl });
  if (!r.ok) return { id: "", error: `workspace-nime lahendus ebaõnnestus: ${r.reason}` };
  const lc = nameOrId.toLowerCase();
  const m = r.workspaces.find((w) => w.name && w.name.toLowerCase() === lc && !w.archived)
    || r.workspaces.find((w) => w.name && w.name.toLowerCase() === lc);
  if (!m) return { id: "", error: `workspace nimega "${nameOrId}" ei leitud (vt: node scripts/workspace-spend-check.mjs --list)` };
  return { id: m.id, name: m.name };
}

function partialMsg(ctx, reason) {
  return `⚠️ XLM kulu-jälgimine OSALINE${ctx ? ` (${ctx})` : ""} ${new Date().toISOString()}
Workspace'i TEGELIKKU kuu-kulu EI saa lugeda (Admin-key OLEMAS, aga): ${reason}
→ 80%-värav EI ole usaldusväärne, kuni viga püsib. Vt konfig: ${XLM_ENV_FILE}`;
}

/**
 * checkWorkspaceSpendAlert — AUTORITEETNE 80%-värav: workspace'i tegelik kuu-kulu (Admin API) vs limiit.
 *   - Admin-key PUUDUB (Individual Org — sk-ant-admin pole loodav) → `{adminless:true}`, EI Telegramit;
 *       80%-hoiatus tuleb Anthropic konsooli e-postist ($160). Logitakse kord (DIRECTIVE 2026-10-08 p1).
 *   - Admin-key OLEMAS aga limiit seadmata / API maas / nime-lahendus katki → Telegram ÜKS KORD/kuu "osaline".
 *   Jooksuta pipeline-alguses (credit-probe) — üks autoriteetne kontroll öö kohta.
 *   Dedup kuu-state-failis (ws_alerted80, partial_alerted, adminless_noted); uus kuu = auto-reset.
 * @returns {Promise<{ok:boolean, partial?:boolean, adminless?:boolean, first?:boolean, note?:string, usd?:number, limit?:number, pct?:number, crossed?:boolean, reason?:string}>}
 */
export async function checkWorkspaceSpendAlert({ adminKey = resolveAdminKey(), limit = resolveLimit(), ctx = "" } = {}) {
  const mk = monthKey();
  const st = readState(mk);
  const firePartial = (reason) => {
    const first = !st.partial_alerted;
    st.partial_alerted = true; writeState(st);
    if (first) sendTelegram(partialMsg(ctx, reason));
    return { ok: false, partial: true, reason, alerted: first };
  };
  if (!adminKey) {
    // Individual Org: sk-ant-admin võtit EI SAA luua (konsoolis pole "Admin keys") → cost_report pole
    //   kättesaadav. ÄRA naga igakuise Telegramiga (DIRECTIVE 2026-10-08 p1). 80%-hoiatus tuleb hoopis
    //   Anthropic KONSOOLI enda e-posti-teavitusest ($160 = 80% × $200). Logi SEE kord (dedup kuu-state).
    const note = `80% hoiatus = Anthropic konsooli e-posti teavitus ($${(THRESHOLD * (limit || 0)).toFixed(0)})`;
    const first = !st.adminless_noted;
    if (first) { st.adminless_noted = true; writeState(st); }
    return { ok: false, adminless: true, first, note, limit };
  }
  if (!(limit > 0)) return firePartial("XLM_SPEND_LIMIT_USD seadmata (ei saa 80% arvutada)");
  // nimi (nt "xlmarket.ee") → RAW workspace_id; "" → kogu org. Lahendus-viga → osaline.
  const wr = await resolveWorkspaceId({ adminKey });
  if (wr.error) return firePartial(wr.error);
  const res = await fetchWorkspaceCostUSD({ adminKey, workspaceId: wr.id });
  if (!res.ok) return firePartial(res.reason);
  if (wr.name) res.scope = `workspace ${wr.name}`;
  // edu → nulli partial-lipp (kui API hiljem katki, alert kordub)
  st.partial_alerted = false;
  st.workspace_usd = res.usd; st.workspace_scope = res.scope; st.workspace_checked = new Date().toISOString();
  const pct = res.usd / limit;
  let crossed = false;
  if (!st.ws_alerted80 && pct >= THRESHOLD) { st.ws_alerted80 = true; crossed = true; }
  writeState(st);
  if (crossed) {
    sendTelegram(`🟠 XLM workspace-kulu ${Math.round(THRESHOLD * 100)}%+ ${mk}
Tegelik kuu-kulu: $${res.usd.toFixed(2)} / limiit $${limit.toFixed(2)} (${(pct * 100).toFixed(0)}%) · ${res.scope}
Allikas: Anthropic Admin cost_report (autoriteetne). Lähened konsooli workspace-piirile → LLM-sammud blokeeruvad piiril.`);
  }
  return { ok: true, partial: false, usd: res.usd, limit, pct: +(pct * 100).toFixed(1), crossed, scope: res.scope };
}

/** currentSpend — loe jooksva kuu kulu-seis (raportiks): MEIE local kulu + viimane workspace-mõõt. */
export function currentSpend() {
  const mk = monthKey();
  const st = readState(mk);
  return {
    month: mk, total_usd: st.total_usd || 0, calls: st.calls || 0, by_model: st.by_model || {},
    by_task: st.by_task || {}, // per-jooks kulu-eristus (jälgitavus, Tarmo 2026-11-19)
    limit_usd: resolveLimit(), ws_alerted80: !!st.ws_alerted80, partial_alerted: !!st.partial_alerted,
    workspace_usd: st.workspace_usd, workspace_scope: st.workspace_scope, workspace_checked: st.workspace_checked,
  };
}

// Puhas (IO-vaba) per-jooks kulu-kaitse otsus — testitav. Tagastab true kui jooksu-delta (hetk − algus) ≥ ülempiir.
// maxUsd null/0/NaN/negatiivne → kaitse väljas (false). Negatiivne delta (nt kuu-vahetus state'is) ei vallanda.
// Kasutus: snapshot currentSpend().total_usd jooksu alguses, kontrolli peale iga chunki (nt en-master-backfill --max-usd).
export function costCapReached(startUsd, currentUsd, maxUsd) {
  if (maxUsd == null || !(Number(maxUsd) > 0)) return false;
  const delta = (Number(currentUsd) || 0) - (Number(startUsd) || 0);
  return delta >= Number(maxUsd);
}
