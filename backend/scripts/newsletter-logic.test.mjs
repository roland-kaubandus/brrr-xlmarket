#!/usr/bin/env node
/**
 * newsletter-logic.test.mjs — PUHAS loogika-test (DB-vaba). Impordib logic.ts OTSE
 * (Node 22 type-stripping). Käivita: node backend/scripts/newsletter-logic.test.mjs
 * Väljub koodiga 1 kui mõni test kukub (CI/eel-commit värav).
 */
import assert from "node:assert/strict"
import {
  CONSENT_TEXT_VERSION,
  CONSENT_SOURCES,
  PUBLIC_FORM_SOURCES,
  CONSENT_STATUSES,
  normalizeEmail,
  isValidEmail,
  normalizeLocale,
  genToken,
  genId,
  normalizeIp,
  normalizeUa,
  buildListUnsubscribeHeaders,
  isHoneypotFilled,
  SlidingWindowRateLimiter,
  shouldSendWelcome,
  shouldRecordPurchaseConsent,
  shouldSendCartReminder,
  parseReminderDelaysMin,
  DEFAULT_REMINDER_DELAYS_MIN,
  evaluateEmailGate,
} from "../src/modules/newsletter/logic.ts"

let pass = 0
let fail = 0
function t(name, fn) {
  try {
    fn()
    pass++
  } catch (e) {
    fail++
    console.error(`❌ ${name}\n   ${e.message}`)
  }
}

// --- Konstandid ---
t("CONSENT_TEXT_VERSION on mittetühi string", () => {
  assert.equal(typeof CONSENT_TEXT_VERSION, "string")
  assert.ok(CONSENT_TEXT_VERSION.length > 0)
})
t("allikad + staatused sisaldavad oodatuid", () => {
  assert.ok(CONSENT_SOURCES.includes("footer"))
  assert.ok(CONSENT_SOURCES.includes("checkout"))
  assert.ok(CONSENT_SOURCES.includes("header"))
  assert.ok(CONSENT_STATUSES.includes("pending"))
  assert.ok(CONSENT_STATUSES.includes("confirmed"))
  assert.ok(CONSENT_STATUSES.includes("unsubscribed"))
})
t("PUBLIC_FORM_SOURCES = ainult header/footer (checkout/account on serveri-poolt)", () => {
  assert.deepEqual([...PUBLIC_FORM_SOURCES].sort(), ["footer", "header"])
  assert.ok(!PUBLIC_FORM_SOURCES.includes("checkout"))
  assert.ok(!PUBLIC_FORM_SOURCES.includes("account"))
})

// --- normalizeEmail ---
t("normalizeEmail trim + lowercase", () => {
  assert.equal(normalizeEmail("  Tarmo@Naissaar.EU "), "tarmo@naissaar.eu")
})
t("normalizeEmail käsitleb null/undefined", () => {
  assert.equal(normalizeEmail(null), "")
  assert.equal(normalizeEmail(undefined), "")
})

// --- isValidEmail ---
t("isValidEmail aktsepteerib korrektse", () => {
  assert.equal(isValidEmail("a@b.ee"), true)
})
t("isValidEmail keeldub vigastest", () => {
  assert.equal(isValidEmail(""), false)
  assert.equal(isValidEmail("ab.ee"), false)
  assert.equal(isValidEmail("a@b"), false)
  assert.equal(isValidEmail("a @b.ee"), false)
  assert.equal(isValidEmail(null), false)
  assert.equal(isValidEmail(123), false)
})
t("isValidEmail keeldub liiga pikast (>254)", () => {
  assert.equal(isValidEmail("a".repeat(250) + "@b.ee"), false)
})

// --- normalizeLocale ---
t("normalizeLocale 2-täheline, muidu et", () => {
  assert.equal(normalizeLocale("EN"), "en")
  assert.equal(normalizeLocale("et"), "et")
  assert.equal(normalizeLocale("xyz"), "et")
  assert.equal(normalizeLocale(""), "et")
  assert.equal(normalizeLocale(null), "et")
})

// --- genToken / genId ---
t("genToken URL-ohutu + unikaalne", () => {
  const a = genToken()
  const b = genToken()
  assert.notEqual(a, b)
  assert.match(a, /^[A-Za-z0-9_-]+$/) // base64url
  assert.ok(a.length >= 40)
})
t("genId prefiksiga + unikaalne", () => {
  const a = genId()
  const b = genId()
  assert.notEqual(a, b)
  assert.match(a, /^nlc_[0-9a-f]{32}$/)
})

// --- normalizeIp ---
t("normalizeIp võtab XFF esimese aadressi", () => {
  assert.equal(normalizeIp("1.2.3.4, 5.6.7.8"), "1.2.3.4")
})
t("normalizeIp fallback kui XFF puudub", () => {
  assert.equal(normalizeIp(null, "9.9.9.9"), "9.9.9.9")
})
t("normalizeIp null kui kõik tühi", () => {
  assert.equal(normalizeIp(null, null), null)
  assert.equal(normalizeIp("", ""), null)
})
t("normalizeIp cap 64 märki", () => {
  const long = "a".repeat(100)
  assert.equal(normalizeIp(long).length, 64)
})

// --- normalizeUa ---
t("normalizeUa cap 512 + null tühjale", () => {
  assert.equal(normalizeUa(null), null)
  assert.equal(normalizeUa("  "), null)
  assert.equal(normalizeUa("Mozilla/5.0"), "Mozilla/5.0")
  assert.equal(normalizeUa("x".repeat(1000)).length, 512)
})

// --- buildListUnsubscribeHeaders (RFC 2369 + 8058) ---
t("päised tühjad kui URL puudub", () => {
  assert.deepEqual(buildListUnsubscribeHeaders(null), {})
  assert.deepEqual(buildListUnsubscribeHeaders(""), {})
})
t("päised URL-iga (ilma mailto)", () => {
  const h = buildListUnsubscribeHeaders("https://xlmarket.ee/api/newsletter/unsubscribe?token=x")
  assert.equal(h["List-Unsubscribe"], "<https://xlmarket.ee/api/newsletter/unsubscribe?token=x>")
  assert.equal(h["List-Unsubscribe-Post"], "List-Unsubscribe=One-Click")
})
t("päised URL + mailto (mailto esimesena)", () => {
  const h = buildListUnsubscribeHeaders("https://xlmarket.ee/u?token=x", "loobu@xlmarket.ee")
  assert.equal(
    h["List-Unsubscribe"],
    "<mailto:loobu@xlmarket.ee?subject=unsubscribe>, <https://xlmarket.ee/u?token=x>"
  )
})

// --- isHoneypotFilled (GO #2) ---
t("isHoneypotFilled: tühi/puudu → false (inimene)", () => {
  assert.equal(isHoneypotFilled(""), false)
  assert.equal(isHoneypotFilled("   "), false)
  assert.equal(isHoneypotFilled(null), false)
  assert.equal(isHoneypotFilled(undefined), false)
  assert.equal(isHoneypotFilled(123), false)
})
t("isHoneypotFilled: täidetud → true (bot)", () => {
  assert.equal(isHoneypotFilled("http://spam.example"), true)
  assert.equal(isHoneypotFilled(" x "), true)
})

// --- SlidingWindowRateLimiter (GO #2) ---
t("rate-limiter: lubab kuni max, siis blokib", () => {
  const rl = new SlidingWindowRateLimiter(3, 1000)
  const now = 1_000_000
  assert.equal(rl.check("ip1", now), true)
  assert.equal(rl.check("ip1", now + 1), true)
  assert.equal(rl.check("ip1", now + 2), true)
  assert.equal(rl.check("ip1", now + 3), false) // 4. üle limiidi
})
t("rate-limiter: aken libiseb — vanad kukuvad välja", () => {
  const rl = new SlidingWindowRateLimiter(2, 1000)
  const now = 2_000_000
  assert.equal(rl.check("ip2", now), true)
  assert.equal(rl.check("ip2", now + 500), true)
  assert.equal(rl.check("ip2", now + 600), false) // 2 akna sees
  assert.equal(rl.check("ip2", now + 1600), true) // esimene (now) väljus → vaba koht
})
t("rate-limiter: võtmed sõltumatud (per-IP)", () => {
  const rl = new SlidingWindowRateLimiter(1, 1000)
  const now = 3_000_000
  assert.equal(rl.check("a", now), true)
  assert.equal(rl.check("a", now + 1), false)
  assert.equal(rl.check("b", now + 1), true) // teine IP ei mõjuta
})

// --- shouldSendWelcome (Tarmo 2026-12-08 parandus: taasaktiveeruja saab tervituskirja) ---
t("shouldSendWelcome: uus tellija (prior puudub) → saadab", () => {
  assert.equal(shouldSendWelcome(null), true)
  assert.equal(shouldSendWelcome(undefined), true)
})
t("shouldSendWelcome: pending → saadab", () => {
  assert.equal(shouldSendWelcome({ status: "pending", unsubscribed_at: null }), true)
})
t("shouldSendWelcome: varem LOOBUNUD (unsubscribed) → saadab (taasaktiveerub) — SEE OLI BUG", () => {
  assert.equal(shouldSendWelcome({ status: "unsubscribed", unsubscribed_at: "2026-12-01T00:00:00Z" }), true)
})
t("shouldSendWelcome: confirmed AGA unsubscribed_at täidetud → saadab (taasaktiveerub)", () => {
  assert.equal(shouldSendWelcome({ status: "confirmed", unsubscribed_at: "2026-12-01T00:00:00Z" }), true)
})
t("shouldSendWelcome: juba-AKTIIVNE (confirmed + pole loobunud) → EI saada (väldib spämmi)", () => {
  assert.equal(shouldSendWelcome({ status: "confirmed", unsubscribed_at: null }), false)
  assert.equal(shouldSendWelcome({ status: "confirmed" }), false)
})

// --- shouldRecordPurchaseConsent (Pakett 2 osa A, ESS §103¹ soft opt-in) ---
t("ostu-nõusolek: lipp sees + e-post + pole opt-out → record", () => {
  assert.equal(shouldRecordPurchaseConsent({ collectionEnabled: true, email: "a@b.ee", optedOut: false }), true)
})
t("ostu-nõusolek: kogumis-lipp maas → EI record (enne go-live)", () => {
  assert.equal(shouldRecordPurchaseConsent({ collectionEnabled: false, email: "a@b.ee", optedOut: false }), false)
})
t("ostu-nõusolek: e-post puudub → EI record", () => {
  assert.equal(shouldRecordPurchaseConsent({ collectionEnabled: true, email: "", optedOut: false }), false)
})
t("ostu-nõusolek: ostja märkis opt-out ('ei soovi pakkumisi') → EI record (parandus #4)", () => {
  assert.equal(shouldRecordPurchaseConsent({ collectionEnabled: true, email: "a@b.ee", optedOut: true }), false)
})

// --- shouldSendCartReminder (Pakett 2 osa B + KEELDUDE parandus #1b) ---
t("korvi-meeldetuletus: lipp sees + pole loobunud → saada", () => {
  assert.equal(shouldSendCartReminder({ collectionEnabled: true, unsubscribed: false }), true)
})
t("korvi-meeldetuletus: SUPPRESSION — loobunu → EI saada (parandus #1b)", () => {
  assert.equal(shouldSendCartReminder({ collectionEnabled: true, unsubscribed: true }), false)
})
t("korvi-meeldetuletus: kogumis-lipp maas → EI saada", () => {
  assert.equal(shouldSendCartReminder({ collectionEnabled: false, unsubscribed: false }), false)
})

// --- parseReminderDelaysMin (env-konfigureeritavad korvi-meeldetuletuse viivitused) ---
t("parseReminderDelaysMin: vaikimisi = [30, 1440]", () => {
  // Vaikimisi 1. meeldetuletus 30 min (Tarmo 2026-12-10 — kiirem kui vana 60, aga mitte 5 min,
  // sest Montonio makse võib kesta 5–10 min). 2. meeldetuletus 24h (1440 min).
  assert.deepEqual([...DEFAULT_REMINDER_DELAYS_MIN], [30, 1440])
})
t("parseReminderDelaysMin: korrektne '60,1440' → [60,1440]", () => {
  assert.deepEqual(parseReminderDelaysMin("60,1440"), [60, 1440])
})
t("parseReminderDelaysMin: test-režiim '5,10' → [5,10]", () => {
  assert.deepEqual(parseReminderDelaysMin("5,10"), [5, 10])
})
t("parseReminderDelaysMin: tühikud '  5 , 10 ' → [5,10]", () => {
  assert.deepEqual(parseReminderDelaysMin("  5 , 10 "), [5, 10])
})
const DEF = [...DEFAULT_REMINDER_DELAYS_MIN] // vigane env → vaikeväärtus (ei triivi vaikeväärtuse muutudes)
t("parseReminderDelaysMin: puudu/tühi → vaikimisi", () => {
  assert.deepEqual(parseReminderDelaysMin(undefined), DEF)
  assert.deepEqual(parseReminderDelaysMin(null), DEF)
  assert.deepEqual(parseReminderDelaysMin(""), DEF)
  assert.deepEqual(parseReminderDelaysMin("   "), DEF)
})
t("parseReminderDelaysMin: mitte-täpselt-2-väärtust → vaikimisi", () => {
  assert.deepEqual(parseReminderDelaysMin("60"), DEF)
  assert.deepEqual(parseReminderDelaysMin("60,120,180"), DEF)
  assert.deepEqual(parseReminderDelaysMin("60,"), DEF)
})
t("parseReminderDelaysMin: mittepositiivne/null/negatiivne → vaikimisi", () => {
  assert.deepEqual(parseReminderDelaysMin("0,10"), DEF)
  assert.deepEqual(parseReminderDelaysMin("5,0"), DEF)
  assert.deepEqual(parseReminderDelaysMin("-5,10"), DEF)
})
t("parseReminderDelaysMin: mitte-täisarv/prügi → vaikimisi", () => {
  assert.deepEqual(parseReminderDelaysMin("5.5,10"), DEF)
  assert.deepEqual(parseReminderDelaysMin("abc,10"), DEF)
  assert.deepEqual(parseReminderDelaysMin("5,xyz"), DEF)
  assert.deepEqual(parseReminderDelaysMin("NaN,10"), DEF)
})

// --- evaluateEmailGate (e-posti värava SSoT-otsus; email.ts delegeerib siia) ---
// REGRESSIOON 2026-12-13: blokeeritud värav → allow=false → sendEmail sent=false → pooleli-korvi
// job EI suurenda reminder_count'i ("meeldetuletust ei tule" bug: varem loendur kasvas, kiri ei läinud).
t("gate: disabled=true blokib KÕIK (ka allowlistitud) — kill-switch esimene", () => {
  assert.deepEqual(
    evaluateEmailGate({ to: "tarmo@naissaar.eu", disabled: true, allowlist: ["tarmo@naissaar.eu"] }),
    { allow: false, reason: "email-disabled" }
  )
})
t("gate: allowlist peal + aadress allowlistis → allow (allowlist-pass)", () => {
  assert.deepEqual(
    evaluateEmailGate({ to: "tarmo@naissaar.eu", disabled: false, allowlist: ["tarmo@naissaar.eu"] }),
    { allow: true, reason: "allowlist-pass" }
  )
})
t("gate: allowlist peal + aadress POLE allowlistis → blokk (allowlist-block)", () => {
  assert.deepEqual(
    evaluateEmailGate({ to: "klient@example.com", disabled: false, allowlist: ["tarmo@naissaar.eu"] }),
    { allow: false, reason: "allowlist-block" }
  )
})
t("gate: prod (allowlist tühi, disabled maas) → saada kõigile (send)", () => {
  assert.deepEqual(
    evaluateEmailGate({ to: "klient@example.com", disabled: false, allowlist: [] }),
    { allow: true, reason: "send" }
  )
})
t("gate: aadress case/whitespace-normaliseeritud enne allowlist-võrdlust", () => {
  assert.equal(
    evaluateEmailGate({ to: "  TARMO@Naissaar.EU ", disabled: false, allowlist: ["tarmo@naissaar.eu"] }).allow,
    true
  )
})

console.log(`\n${fail === 0 ? "✅" : "🔴"} newsletter-logic: ${pass} õnnestus, ${fail} kukkus`)
process.exit(fail === 0 ? 0 : 1)
