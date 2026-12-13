// scripts/gen-locale-profiles.mjs — SSoT=config/locales/*.json — ÄRA MUUDA KÄSITSI
// Backend-koopia (.ts, mitte .json): medusa build = tsc per-fail, EI bundle .json → .ts
// kompileerub .js-ks ja on alati runtime'is. Loe: backend/src/lib/locale-profile.ts.
/* eslint-disable */
const LOCALES = {
  "_generated": "scripts/gen-locale-profiles.mjs — SSoT=config/locales/*.json — ÄRA MUUDA KÄSITSI",
  "en": {
    "locale": "en",
    "label": "English",
    "intlLocale": "en-IE",
    "number": {
      "decimal": ".",
      "thousands": ","
    },
    "currency": {
      "code": "EUR",
      "position": "before",
      "spaceBeforeSymbol": false
    },
    "units": {
      "mm": "mm",
      "cm": "cm",
      "m": "m",
      "km": "km",
      "kg": "kg",
      "g": "g",
      "l": "l",
      "ml": "ml",
      "celsius": "°C",
      "watt": "W"
    },
    "unitExceptionWords": {
      "tire/rim": [
        "tire",
        "tyre",
        "rim",
        "wheel spacer",
        "wheel adapter",
        "bolt pattern",
        "pcd"
      ],
      "tv/screen": [
        "tv",
        "television",
        "screen",
        "monitor",
        "display",
        "projector"
      ],
      "pipe/thread": [
        "pipe",
        "thread",
        "fitting",
        "nipple",
        "valve",
        "flange",
        "npt",
        "bsp"
      ],
      "bicycle": [
        "bicycle",
        "bike",
        "cyclist",
        "bike frame",
        "bike chain",
        "bike tire",
        "exercise bike",
        "spin bike"
      ]
    }
  },
  "es": {
    "locale": "es",
    "label": "Español",
    "_note": "TEST-PROFIIL (HARD RULE #14 §4) — tõestab, et uue keele lisamine on AINULT fail, mitte kood. Tahtlikult ET-st erinev (punkt-tuhandeline vs ET tühik) → tõestab, et vorming tuleb profiilist. EI lisata poodi ilma tõlgeteta.",
    "intlLocale": "es-ES",
    "number": {
      "decimal": ",",
      "thousands": "."
    },
    "currency": {
      "code": "EUR",
      "position": "after",
      "spaceBeforeSymbol": true
    },
    "units": {
      "mm": "mm",
      "cm": "cm",
      "m": "m",
      "km": "km",
      "kg": "kg",
      "g": "g",
      "l": "l",
      "ml": "ml",
      "celsius": "°C",
      "watt": "W"
    },
    "unitExceptionWords": {
      "neumático/llanta": [
        "neumático",
        "llanta",
        "rueda",
        "separador de rueda",
        "adaptador de rueda",
        "patrón de pernos"
      ],
      "tv/pantalla": [
        "tv",
        "televisor",
        "pantalla",
        "monitor",
        "proyector"
      ],
      "tubo/rosca": [
        "tubo",
        "rosca",
        "racor",
        "boquilla",
        "válvula",
        "brida",
        "npt",
        "bsp"
      ],
      "bicicleta": [
        "bicicleta",
        "bici",
        "ciclista",
        "cuadro de bici",
        "cadena de bici",
        "bici estática"
      ]
    }
  },
  "et": {
    "locale": "et",
    "label": "Eesti",
    "intlLocale": "et-EE",
    "number": {
      "decimal": ",",
      "thousands": " "
    },
    "currency": {
      "code": "EUR",
      "position": "after",
      "spaceBeforeSymbol": true
    },
    "units": {
      "mm": "mm",
      "cm": "cm",
      "m": "m",
      "km": "km",
      "kg": "kg",
      "g": "g",
      "l": "l",
      "ml": "ml",
      "celsius": "°C",
      "watt": "W"
    },
    "unitExceptionWords": {
      "rehv/velg": [
        "rehv",
        "velg",
        "velje",
        "rattavahetük",
        "rattadistants",
        "rattaadapter",
        "veljeadapter",
        "poldimuster",
        "poldijaotus"
      ],
      "teler/ekraan": [
        "teler",
        "ekraan",
        "monitor",
        "kuvar",
        "projektor"
      ],
      "toru/keere": [
        "toru",
        "keere",
        "keerme",
        "liitmik",
        "nippel",
        "niple",
        "ventiil",
        "fitting",
        "äärik",
        "npt",
        "bsp"
      ],
      "jalgratas/velotrenažöör": [
        "jalgratt",
        "ratturi",
        "rattaraam",
        "rattakett",
        "rattarehv",
        "velotrenažöör",
        "velotrenaž",
        "spinningrat"
      ]
    }
  }
} as const;
export default LOCALES;
