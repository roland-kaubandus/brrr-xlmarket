/**
 * credit-guard.mjs — ÜKS SSoT krediidi-tõrke tuvastuseks + krediit-probe.
 *
 * Kasutajad (kõik LLM-sammud jagavad SAMA definitsiooni — DRY, HARD RULE #5 "üks transform"):
 *   [4] pipeline-classify.mjs   — mid-run credit → exit 3
 *   [6] spec-extract-skus.mjs   — mid-run credit → exit 3
 *   [6.5] pipeline-content-gen.mjs — mid-run credit → exit 3 (rc=3 DEGRADE)
 *   probe: credit-probe.mjs     — pipeline-alguse värav (1-token proov)
 *
 * MIKS: krediidi-tõrge (HTTP 400/402 "credit balance too low") ≠ API-maas (timeout/5xx).
 *   Krediit → DEGRADE (skip LLM, laoseis JÄTKUB). API-maas → süsteemne (loud alert).
 *   Üks definitsioon → sammud ei lahkne (nagu [6.5] hook + backfill jagavad transform'i).
 */

import { isUsageLimitError, alertUsageLimit, alertCreditLow } from "./spend-guard.mjs";

// Krediidi-/arve-tõrge. Anthropic tagastab HTTP 400 invalid_request_error "Your credit balance is too low".
// (400/402 EI retry'ta — tuleb otse vea-stringina.) Regex katab ka billing/quota variandid + tulevased brändid.
// NB: workspace SPEND-CAP ("specified workspace API usage limits") on ERINEV asi → spend-guard.isUsageLimitError.
//   isCreditError EI tohi seda matchida (muidu "regain access" läheks krediit-degradeks ilma usage-alertita).
export function isCreditError(err) {
  const s = String(err || "");
  if (isUsageLimitError(s)) return false; // usage-cap ≠ krediit-balance — eraldi käsitlus (spend-guard)
  return /credit balance|credit_balance|billing|insufficient.?(?:quota|funds|credit)|HTTP 40[23]|Plans & Billing|too low/i.test(s);
}

/**
 * isDegradeError — ÜHINE mid-run degrade-värav: krediit-balance VÕI workspace spend-cap/tier.
 *   MÕLEMAD → DEGRADE (exit 3: LLM-sammud skip, laoseis/hind/reindeks JÄTKUB — täpselt nagu 402).
 *   Transient per-minute 429 EI ole degrade (isUsageLimitError tagastab false → makeCaller retry'b).
 *
 *   MIKS ERALDI isCreditError'ist (Tarmo 2026-10-14 Fix 1 CRITICAL): mid-run sammud ([4] classify,
 *   [6] spec, [6.5] content-gen) kasutasid isCreditError'it, mis usage-cap'i (HTTP 400 "workspace
 *   API usage limit" / 429 tier) puhul tagastab FALSE → kesk-jooksu spend-cap läks SÜSTEEMSEKS
 *   abordiks (exit 1) → laoseis/hind/reindeks jäid TEGEMATA. Nüüd mid-run kasutab isDegradeError'it
 *   → usage-cap = sama degrade-signaal kui krediit → exit 3, laoseis jätkub. Probe (probeCredit)
 *   eristab endiselt usage vs credit (eri alert); mid-run vajab ainult "kas degrade-väärt billing-viga".
 */
export function isDegradeError(err) {
  return isUsageLimitError(err) || isCreditError(err);
}

/** degradeKind — degrade liik: 'usage' (spend-cap/tier) | 'credit' (balance) | null. Mid-run alert-valikuks. */
export function degradeKind(err) {
  if (isUsageLimitError(err)) return "usage";
  if (isCreditError(err)) return "credit";
  return null;
}

/**
 * alertDegradeOnce — mid-run FAIL-LOUD: usage-limit → alertUsageLimit (Telegram, 1×/protsess, dedup).
 *   Krediit-balance → alertCreditLow (Telegram, 1×/protsess JA 1×/päev dedup — EI 18k×-spämm, AGA
 *   "esimesel veal hoiata", Tarmo 2026-12-14). Kutsu enne exit(3), kui degrade tuvastatud.
 * @returns {'usage'|'credit'|null} tuvastatud liik
 */
export function alertDegradeOnce(err, { ctx = "" } = {}) {
  if (isUsageLimitError(err)) { alertUsageLimit(err, { ctx }); return "usage"; }
  if (isCreditError(err)) { alertCreditLow(err, { ctx }); return "credit"; }
  return null;
}

/**
 * probeCredit — üks odav 1-token päring. Eristab: krediit OK / usage-cap / krediit maas / API maas.
 *   TIMEOUT/network/5xx = API maas (süsteemne), MITTE krediit — "ära aja segamini" (Tarmo).
 *   'usage' = workspace SPEND-CAP täis (erineb krediidist; react-alert kutsujas, vt credit-probe.mjs).
 * @returns {Promise<{status:'ok'|'usage'|'credit'|'api', detail:string}>}
 */
export async function probeCredit({ apiKey, model = "claude-haiku-4-5", timeoutMs = 15000 } = {}) {
  if (!apiKey) return { status: "api", detail: "ANTHROPIC_API_KEY puudub" };
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "x-api-key": apiKey, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({ model, max_tokens: 1, messages: [{ role: "user", content: "hi" }] }),
      signal: ctrl.signal,
    });
    if (r.ok) return { status: "ok", detail: `HTTP ${r.status}` };
    let body = "";
    try { body = await r.text(); } catch { /* ignore */ }
    // workspace SPEND-CAP ("specified workspace API usage limits ... regain access on ...") 400/429.
    //   ERINEB krediidist — react-alert (1b) kutsujas. Kontroll ENNE krediiti (mõlemad võivad 400 olla).
    if ((r.status === 400 || r.status === 429) && isUsageLimitError(body)) {
      return { status: "usage", detail: `HTTP ${r.status}: ${body.slice(0, 160)}` };
    }
    // 400/402/403 + krediidi-signatuur = KREDIIT (degrade). 400 ilma krediidi-signatuurita = süsteemne.
    if ((r.status === 400 || r.status === 402 || r.status === 403) && isCreditError(body)) {
      return { status: "credit", detail: `HTTP ${r.status} krediit` };
    }
    // 401 auth / 400 muu / 429 / 5xx = API-probleem (süsteemne, MITTE krediit).
    return { status: "api", detail: `HTTP ${r.status}: ${body.slice(0, 120)}` };
  } catch (e) {
    // timeout (AbortError) / võrgu-viga = API maas, MITTE krediit.
    return { status: "api", detail: `${e && e.name === "AbortError" ? "timeout" : "network"}: ${String(e && e.message || e).slice(0, 80)}` };
  } finally {
    clearTimeout(t);
  }
}
