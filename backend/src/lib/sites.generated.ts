// scripts/gen-site-profiles.mjs — SSoT=config/sites/*.json — ÄRA MUUDA KÄSITSI
// Backend-koopia (.ts, mitte .json): medusa build = tsc per-fail, EI bundle .json → .ts
// kompileerub .js-ks ja on alati runtime'is. Loe: backend/src/lib/site-profile.ts.
/* eslint-disable */
const SITES = {
  "_generated": "scripts/gen-site-profiles.mjs — SSoT=config/sites/*.json — ÄRA MUUDA KÄSITSI",
  "ee": {
    "id": "ee",
    "country": "EE",
    "languages": [
      "et",
      "en"
    ],
    "defaultLocale": "et",
    "regionId": "reg_01KMRXWSNXSYE4530A3K2BK86W",
    "currency": "EUR",
    "vat": {
      "shopCountry": "EE",
      "rate": 0.24,
      "reverseChargeEnabled": false
    },
    "warehouse": {
      "stockLocationId": "sloc_01KMS031MMFKPQW68WAE67PKXH",
      "label": "Pärnu mnt 211 (Tallinn)"
    },
    "company": {
      "name": "Roland Kaubandus OÜ",
      "reg": "10327682",
      "vat": "EE100217007",
      "address": "Pärnu mnt 211, 11624 Tallinn",
      "email": "info@xlmarket.ee",
      "emailB2b": "b2b@xlmarket.ee",
      "phone": "+372 53 434 434",
      "domain": "xlmarket.ee"
    },
    "timezone": "Europe/Tallinn",
    "legalKey": "ee"
  },
  "es-test": {
    "id": "es-test",
    "test": true,
    "country": "ES",
    "languages": [
      "es",
      "en"
    ],
    "defaultLocale": "es",
    "regionId": "",
    "currency": "EUR",
    "vat": {
      "shopCountry": "ES",
      "rate": 0.21,
      "reverseChargeEnabled": false
    },
    "warehouse": {
      "stockLocationId": "",
      "label": "(test)"
    },
    "company": {
      "name": "(test)",
      "reg": "",
      "vat": "",
      "address": "",
      "email": "",
      "emailB2b": "",
      "phone": "",
      "domain": ""
    },
    "timezone": "Atlantic/Canary",
    "legalKey": "es",
    "_note": "AINULT testprofiil — HARD RULE #14 tõestus (KM 21% riigist ES, mitte keelest). test:true → activeSite() EI aktiveeri ilma SITE_ALLOW_TEST=1 (ainult test-site-vat.mjs). EI tohi olla aktiivne prod-is, sitemapis ega feedides. EI lisata poodi ilma tõlgete/region/company sisuta."
  }
} as const;
export default SITES;
