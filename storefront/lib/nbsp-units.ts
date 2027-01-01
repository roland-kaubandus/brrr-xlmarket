// Kuvamis-transform (EI muuda DB-d): lisab arvu ja ühiku vahele mittekatkeva
// tühiku (U+00A0), et need ei murduks reavahetusel lahku ("7,1 kN" → "7,1\u00A0kN").
// Locale-agnostiline — ühikud on universaalsed sümbolid (HARD RULE #14: 0 per-locale haru).
// Rakendatakse AINULT kuvamisel (pealkiri, kirjeldus, spec-väärtus) komponentides.

// Pikemad ühikud ENNE lühemaid (alternatsioon vasakult paremale) — nt kW enne W, °C enne °.
const UNITS = [
  "mm²", "cm²", "m²", "m³",
  "kWh", "kVA", "kW", "kN", "kg", "km", "kPa", "MPa", "mAh", "Nm", "Hz",
  "cm", "mm", "ml", "bar", "psi", "°C", "°F", "kV", "mV", "°",
  "W", "V", "A", "L", "m", "g", "t", "%",
]

// arv (7,1 · 90 · 1.234,5) + tavaline tühik + ühik, mis EI ole pikema sõna osa
const UNIT_RE = new RegExp(
  `(\\d[\\d.,]*)\\u0020(${UNITS.join("|")})(?![\\p{L}])`,
  "gu",
)

export function nbspUnits(s: string | null | undefined): string {
  if (!s) return s ?? ""
  return s.replace(UNIT_RE, (_m, num: string, unit: string) => `${num}\u00A0${unit}`)
}
