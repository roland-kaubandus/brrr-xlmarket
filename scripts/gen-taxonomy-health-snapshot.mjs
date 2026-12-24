#!/usr/bin/env node
/**
 * gen-taxonomy-health-snapshot.mjs — genereerib `storefront/public/xl-admin/taxonomy-health.json`
 * (XL Admin → Taxonomy Health lehe deploy-aegne snapshot).
 *
 * MIKS: taxonomy-health leht jooksis varem invariant-skripti KONTEINERIS (execFile). Standalone
 * storefront-konteineris EI ole skripti ega taksonoomia-yaml-i ega pg-DB-ühendust → leht krahhis.
 * Nüüd deploy genereerib snapshot'i HOSTIL (DB + skript + yaml olemas) → build küpsetab JSON-i
 * `public/`-i → leht loeb staatilist faili. (Sama muster: kalibreerimine calib-*.json, slug-redirects.)
 *
 * Jookseb HOSTIL deploy-ajal (coolify-deploy.sh regen_taxonomy_health). DB-creds env-ist:
 *   PGHOST/PGPORT/PGPASSWORD (deploy resolvib db-konteineri bridge-IP + parooli dünaamiliselt).
 * Ilma DB-ta: invariant-skript degradeerub (DB-invariandid skip), snapshot ikka valiidne.
 *
 * generated_at MÜRA: invariant-tulemused muutuvad harva, aga generated_at iga jooks. Et mitte
 * committida müra igal deploy'l → kui AINUS erinevus committed-failist on generated_at väärtus,
 * EI kirjuta (jätab vana faili) → "SAME". Muidu kirjutab uue → "CHANGED". (Nagu slug-redirects.)
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs"
import { resolve, dirname } from "node:path"
import { fileURLToPath } from "node:url"
import { execFileSync } from "node:child_process"

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(HERE, "..")
const SCRIPT = resolve(HERE, "check-taxonomy-invariants.mjs")
const OUT = resolve(ROOT, "storefront/public/xl-admin/taxonomy-health.json")

/** Jooksuta invariant-skript, eralda valiidne JSON (skript võib printida mitte-JSON prefiksi). */
function generate() {
  // exit != 0 kui CRIT-fail, AGA stdout sisaldab ikka JSON-i → ära katkesta exit-koodi pärast.
  let raw = ""
  try {
    raw = execFileSync("node", [SCRIPT, "--json"], {
      cwd: ROOT,
      maxBuffer: 32 * 1024 * 1024,
      encoding: "utf8",
      env: process.env,
    })
  } catch (e) {
    raw = (e.stdout && e.stdout.toString()) || ""
  }
  const i = raw.indexOf("{")
  if (i < 0) throw new Error("invariant-skript ei tagastanud JSON-i (stdout tühi?)")
  const obj = JSON.parse(raw.slice(i))
  const list = Array.isArray(obj.results) ? obj.results : obj.invariants
  if (!Array.isArray(list) || !list.length) throw new Error("invariant-JSON-is 0 kirjet")
  return obj
}

/** Võrdle ignoreerides generated_at → kas sisu (tulemused) päriselt muutus? */
function sameIgnoringTimestamp(a, b) {
  const strip = (o) => JSON.stringify({ ...o, generated_at: "" })
  return strip(a) === strip(b)
}

const next = generate()
const isCheck = process.argv.includes("--check")

let cur = null
if (existsSync(OUT)) {
  try {
    cur = JSON.parse(readFileSync(OUT, "utf8"))
  } catch {
    cur = null
  }
}

if (isCheck) {
  if (!cur || !sameIgnoringTimestamp(cur, next)) {
    console.error("❌ taxonomy-health.json EI ole sünkroonis invariant-tulemustega.")
    process.exit(1)
  }
  console.log("✅ taxonomy-health.json sünkroonis.")
} else if (cur && sameIgnoringTimestamp(cur, next)) {
  console.log("SAME") // ainult generated_at erineks → ära committa müra
} else {
  writeFileSync(OUT, JSON.stringify(next, null, 2) + "\n")
  const crit = (next.invariants || next.results || []).filter((r) => !r.pass && r.severity === "CRIT").length
  console.log(`CHANGED (${(next.invariants || next.results || []).length} invarianti, ${crit} CRIT-fail)`)
}
