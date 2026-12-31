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
    "vat": {
      "shopCountry": "EE",
      "rate": 0.24,
      "reverseChargeEnabled": false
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
    },
    "specLabels": {
      "dimensions": "Dimensions (H×W×L)",
      "weight": "Weight",
      "weightNet": "Weight (net)",
      "weightGross": "Packaged weight",
      "voimsus": "Power",
      "pinge": "Voltage",
      "kaal": "Weight",
      "poorlemiskiirus": "Speed",
      "rpm": "Speed",
      "rohk": "Pressure",
      "max_rohk": "Max. pressure",
      "maht": "Volume",
      "paagi_maht": "Tank volume",
      "ohuvool": "Air flow",
      "vooluhulk": "Flow rate",
      "myra": "Noise",
      "maarimine": "Lubrication",
      "materjal": "Material",
      "keevitusvool": "Welding current",
      "ketta_labamoot": "Disc diameter",
      "tuulekiirus": "Wind speed",
      "aku_maht": "Battery capacity",
      "lainekuju": "Waveform",
      "thd": "THD",
      "pinge_sisend": "Input voltage",
      "puhkevoimsus": "Peak power",
      "usb_otsikud": "USB ports"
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
    "vat": {
      "_note": "TEST-PROFIIL: tahtlikult ES 21% + shopCountry ES → tõestab, et KM-määr tuleb profiilist, mitte koodist (HARD RULE #14). EE-pood kasutab et.json/en.json (24%).",
      "shopCountry": "ES",
      "rate": 0.21,
      "reverseChargeEnabled": false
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
    },
    "specLabels": {
      "dimensions": "Dimensiones (Al×An×L)",
      "weight": "Peso",
      "voimsus": "Potencia",
      "pinge": "Voltaje",
      "kaal": "Peso",
      "poorlemiskiirus": "Velocidad",
      "rpm": "Velocidad",
      "rohk": "Presión",
      "max_rohk": "Presión máx.",
      "maht": "Volumen",
      "paagi_maht": "Capacidad del depósito",
      "ohuvool": "Flujo de aire",
      "vooluhulk": "Caudal",
      "myra": "Ruido",
      "maarimine": "Lubricación",
      "materjal": "Material",
      "keevitusvool": "Corriente de soldadura",
      "ketta_labamoot": "Diámetro del disco",
      "tuulekiirus": "Velocidad del viento",
      "aku_maht": "Capacidad de la batería",
      "lainekuju": "Forma de onda",
      "thd": "THD",
      "pinge_sisend": "Voltaje de entrada",
      "puhkevoimsus": "Potencia máxima",
      "usb_otsikud": "Puertos USB"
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
    "vat": {
      "shopCountry": "EE",
      "rate": 0.24,
      "reverseChargeEnabled": false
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
    },
    "specLabels": {
      "dimensions": "Mõõdud (K×L×P)",
      "weight": "Kaal",
      "weightNet": "Kaal (neto)",
      "weightGross": "Pakendiga kaal",
      "voimsus": "Võimsus",
      "pinge": "Pinge",
      "kaal": "Kaal",
      "poorlemiskiirus": "Pöörlemiskiirus",
      "rpm": "Pöörlemiskiirus",
      "rohk": "Rõhk",
      "max_rohk": "Max. rõhk",
      "maht": "Maht",
      "paagi_maht": "Paagi maht",
      "ohuvool": "Õhuvool",
      "vooluhulk": "Vooluhulk",
      "myra": "Müra",
      "maarimine": "Määrimine",
      "materjal": "Materjal",
      "keevitusvool": "Keevitusvool",
      "ketta_labamoot": "Ketta läbimõõt",
      "tuulekiirus": "Tuulekiirus",
      "aku_maht": "Aku maht",
      "lainekuju": "Lainekuju",
      "thd": "THD",
      "pinge_sisend": "Sisendpinge",
      "puhkevoimsus": "Tippvõimsus",
      "usb_otsikud": "USB-pesad"
    }
  }
} as const;
export default LOCALES;
