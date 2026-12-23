# Vaikselt-neelavate catch'ide audit — 2026-12-23

**Käsk (Tarmo):** kõik vaikselt neelavad catch'id — **nimekiri ENNE muutmist**, kriitilised kohe, lint uute vastu. Hüpotees: "saabunud aga ei saabunud" viga on sama muster.

## Kokkuvõte

**Hüpotees EI pidanud paika (ümber lükatud).** "Märgi saabunuks" näidik-viga EI olnud neelatud catch — see oli **React stale-prop** (näidik luges read-only propist, mitte värskendatud lokaalsest state'ist; parandatud eraldi, commit `3258720d`). DB-s receive **salvestus õigesti** kogu aeg.

**Audit-tulemus: 0 kriitilist vaikset neelamist.** Kõik backend request-raja operatsioonid on juba **fail-loud** (logger.error + Telegram, HARD RULE #5). Tühjad `catch {}` storefrontis on kõik healoomulised fallback'id (localStorage / event / keha-parse / no-leak-disain).

---

## Nimekiri (enne muutmist)

### Storefront — tühjad `catch {}` (5, KÕIK healoomulised)

| Koht | Mis | Hinnang |
|---|---|---|
| `components/CardBuyButton.tsx:105` | `window.dispatchEvent(...)` | dispatchEvent ei saa sisuliselt kukkuda; korvi tegelik tulem on `res.ok` harus. **Healoomuline.** |
| `components/NavCartButton.tsx:19` | `localStorage.getItem` badge-count | localStorage puudub/blokeeritud → badge 0 (kosmeetiline). **Healoomuline.** |
| `components/WishlistPage.tsx:26` | `JSON.parse(localStorage)` | rikutud/puuduv JSON → tühi nimekiri (ohutu fallback). **Healoomuline.** |
| `lib/add-to-cart.ts:97` | `addRes.clone().json()` message-parse | viga ise tagastatakse `{ok:false, kind:"stock_or_variant"}` all; parse on ainult sõnumi-kaunistus. **Healoomuline.** |
| `lib/add-to-cart.ts:105` | `localStorage` count-cache write | kosmeetiline badge-cache; korv ise õnnestus. **Healoomuline.** |

→ **Kõik 5 said põhjendava kommentaari** (`catch { /* miks */ }`), et kavatsus oleks dokumenteeritud ja guard neid ei märgistaks.

### Storefront — fire-and-forget `.catch(() => {})` (8, KÕIK healoomulised)

| Koht | Mis | Hinnang |
|---|---|---|
| `lib/auth.ts:112` | `requestPasswordReset` fetch | **Tahtlik no-leak disain** — alati edukas, et server ei paljasta konto olemasolu. Dokumenteeritud. |
| `lib/admin-actions.ts:63,72` | `notifyTelegram(...)` | Telegram-saatmise kaitse; tegevuse-viga ise on `console.error` fail-loud catch'i sees. **Healoomuline.** |
| `components/admin/AdminProvider.tsx:29` | `whoami` client-check | kukkus → admin-email jääb seadmata (turvaline vaikeväärtus). **Healoomuline.** |
| `components/CookieConsent.tsx:14` | i18n `import()` | tõlke-import kukub → fallback-tekst. **Healoomuline.** |
| `lib/category-cache.ts:77` | `void refresh()` taustavärskendus | best-effort cache-soojendus. **Healoomuline.** |
| `app/api/admin/storage-selftest/route.ts:71,72` | `deleteObject(...)` cleanup | test-objekti koristus. **Healoomuline.** |

### Backend — tühjad `catch {}` (18, KÕIK `src/scripts/*.mjs`)

Kõik 18 on CLI tõlke-tööriista skriptides (`translate-*.mjs`, `translation-lib.mjs`): log-faili `appendFileSync`, `process.kill`, temp-faili `unlinkSync`. **Mitte request-rajal.** Best-effort log/cleanup. **Healoomulised.**

### Backend — request-rada (`src/api`, `src/subscribers`, `src/workflows`)

**0 tühja `catch {}`.** Kõik `.catch(() => {})` on `notifyTelegram(...)` / pg-ühenduse `c.end()` / selftest `deleteObject` peal. Tegelikud operatsiooni-vead logitakse `logger.error` + raporteeritakse Telegramiga (kontrollitud: `credit-note-issue.ts`, `order-placed.ts`, `email.ts`). **HARD RULE #5 juba täidetud.**

---

## Muudatused

1. **5 tühja `catch {}` → põhjendav kommentaar** (CardBuyButton, NavCartButton, WishlistPage, add-to-cart ×2).
2. **Lint uute vastu = S36 GUARD smoke-test** (`e2e/staging-smoke.spec.ts`). Eslint puudub repos → guard järgib olemasolevat S33 grep-valve mustrit. Skaneerib storefront `app/components/lib` + `backend/src` (va `src/scripts`); tühi `catch {}` ilma kommentaarita → test FAIL. Jookseb iga HARD RULE #13 smoke-komplektis → iga deploy püüab uue dokumenteerimata vaikse catch'i.
