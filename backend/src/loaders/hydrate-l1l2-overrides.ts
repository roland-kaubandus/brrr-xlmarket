/**
 * hydrate-l1l2-overrides — boot-loader: l1_l2_overrides klassifikaatori-reeglid DB ↔ fail sünk.
 *
 * Tarmo correction 1 (2026-12-29): l1-l2-overrides.json on konteineri-fail, mida
 * categorization-queue `create_rule` kirjutab runtime'is → Coolify redeploy HÄVITAB
 * uued reeglid. DB (xl_setting key='l1_l2_overrides') = PÜSIV SSoT.
 *
 * MIKS loader, mitte resolver-muudatus: resolver.mjs loeb faili SÜNKROONSELT (readFileSync)
 * klassifikaatori kuumal teel. DB-päring sinna lisaks riski. Selle asemel: boot'il kirjutame
 * DB-väärtuse FAILI → resolver loeb edasi faili (muutmata), aga fail peegeldab nüüd püsivat DB-d.
 *
 * Boot-loogika:
 *   - DB tühi  → seemne DB git-baseline FAILIST (esimene boot peale migratsiooni).
 *   - DB olemas → kirjuta FAIL DB-st (värske konteiner saab püsiva seisu → redeploy-kindel).
 *
 * FAIL-SAFE (HARD #6): DB kättesaamatu boot'il → log + jätka (resolver langeb git-baseline failile).
 */
import { Client } from "pg"
import fs from "fs"
import path from "path"
import { getSetting, setSetting } from "../lib/xl-setting.js"

const RULES_DIR = path.resolve(process.cwd(), "src/taxonomy/rules")
const L1L2_PATH = path.join(RULES_DIR, "l1-l2-overrides.json")
const KEY = "l1_l2_overrides"

function makeClient(): Client {
  if (process.env.DATABASE_URL) {
    return new Client({ connectionString: process.env.DATABASE_URL })
  }
  return new Client({
    host: process.env.PGHOST || "localhost",
    port: Number(process.env.PGPORT) || 5435,
    user: process.env.PGUSER || "xlmarket",
    password: process.env.PGPASSWORD,
    database: process.env.PGDATABASE || "xlmarket",
  })
}

export default async function hydrateL1L2Overrides() {
  const c = makeClient()
  try {
    await c.connect()
    const dbVal = await getSetting(c, KEY)
    if (dbVal == null) {
      let fileRaw = '{"overrides":{}}'
      try {
        fileRaw = fs.readFileSync(L1L2_PATH, "utf-8")
      } catch {
        /* fail puudub → tühi seeme */
      }
      await setSetting(c, KEY, fileRaw, {
        changedBy: "loader",
        reason: "seed l1_l2_overrides from git baseline",
      })
      console.log("[hydrate-l1l2] xl_setting seemnedatud git-baseline failist")
    } else {
      const out = dbVal.endsWith("\n") ? dbVal : dbVal + "\n"
      fs.writeFileSync(L1L2_PATH, out, "utf-8")
      console.log("[hydrate-l1l2] l1-l2-overrides.json hüdreeritud DB-st (redeploy-kindel)")
    }
  } catch (err: any) {
    console.error(
      "[hydrate-l1l2] EI SAANUD sünkida (mittefataalne, resolver kasutab git-baseline faili):",
      err?.message || err
    )
  } finally {
    try {
      await c.end()
    } catch {
      /* ignore */
    }
  }
}
