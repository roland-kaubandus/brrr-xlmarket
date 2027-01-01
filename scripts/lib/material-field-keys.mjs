// scripts/lib/material-field-keys.mjs
// SSoT: millised spec-väljade võtmed on MATERJAL/VÄRV/PIND/TÜÜP (deterministliku tõlke sihtväljad).
// Kasutavad nii kuiv-analüüs, backfill-runner kui öine hook — üks loend, mitu kutsujat.
export const MATERIAL_KEY_RE = /(materjal|materijal|materaal|materija|materjaal|mater$|^mater|mater_|_mater|material|^varv|varvus|^vari$|^värv|varvi|kate_|_kate|pinnakaitse|pinna_kaitse|korrosioon|katte_|_materjal|color|lens_color|^tyyp$|_tyyp|tüüp|^type$|_type$|display_type|design_tyyp)/i;
