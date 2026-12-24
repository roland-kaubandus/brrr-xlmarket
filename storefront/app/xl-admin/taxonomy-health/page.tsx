/**
 * Taxonomy Health Dashboard — spec F5.7
 *
 * ARHITEKTUUR 2026-12-24 (live-spawn → deploy-snapshot): varem jooksis see leht
 * `scripts/check-taxonomy-invariants.mjs --json` KONTEINERIS (execFile). Standalone
 * storefront-konteineris EI ole seda skripti ega taksonoomia-yaml-i ega pg-DB-ühendust →
 * leht KRAHHIS igal laadimisel ("Cannot find module …/scripts/check-taxonomy-invariants.mjs",
 * BOOTSTRAP-rida). Nüüd (nagu kalibreerimine + slug-redirects): deploy genereerib snapshot'i
 * HOSTIL (kus DB + skript + yaml on olemas) → `storefront/public/xl-admin/taxonomy-health.json`
 * → build küpsetab selle `public/`-i → see leht LOEB staatilist JSON-faili (fail-safe, 0 spawn).
 * Regen: coolify-deploy.sh regen_taxonomy_health(). Host-dev fallback: kui snapshot puudub, AGA
 * skript on olemas (repo-juur), jooksuta live (dev-mugavus); muidu näita selget "snapshot puudub".
 */

import { execFile } from "node:child_process"
import { existsSync } from "node:fs"
import { readFile } from "node:fs/promises"
import { resolve } from "node:path"
import { promisify } from "node:util"
import { intlLocale } from "@/lib/medusa"
import { getTranslations, t } from "@/lib/i18n"
import { getAdminLocale } from "@/lib/admin-locale"

const execFileAsync = promisify(execFile)

export const dynamic = "force-dynamic"

interface InvariantResult {
  id: string
  title: string
  severity: "CRIT" | "WARN"
  pass: boolean
  detail: string
}

/** Skripti väljund kasutab `invariants`; see leht `results`. Normaliseeri kumbki. */
function normalizePayload(raw: Record<string, unknown>): InvariantsPayload {
  const list = (Array.isArray(raw.results) ? raw.results : raw.invariants) as InvariantResult[] | undefined
  return {
    generated_at: typeof raw.generated_at === "string" ? raw.generated_at : new Date().toISOString(),
    results: (list || []).filter((r) => r && !((r as { deprecated?: boolean }).deprecated)),
  }
}

interface InvariantsPayload {
  generated_at: string
  results: InvariantResult[]
}

const CACHE_TTL_MS = 60_000
let invariantsCache: { data: InvariantsPayload; cachedAt: number } | null = null

/** Snapshot-JSON asukohad: konteiner (process.cwd()=/app/public) + host-dev (repo-juurest). */
function snapshotCandidates(): string[] {
  return [
    resolve(process.cwd(), "public/xl-admin/taxonomy-health.json"), // standalone konteiner: /app/public
    resolve(process.cwd(), "storefront/public/xl-admin/taxonomy-health.json"), // host: repo-juur cwd
    resolve(process.cwd(), "../storefront/public/xl-admin/taxonomy-health.json"),
  ]
}

async function runInvariants(): Promise<InvariantsPayload> {
  if (invariantsCache && Date.now() - invariantsCache.cachedAt < CACHE_TTL_MS) {
    return invariantsCache.data
  }

  // (1) ESMANE: deploy-aegne snapshot (public/xl-admin/taxonomy-health.json). Konteineris AINUS tee.
  for (const p of snapshotCandidates()) {
    if (!existsSync(p)) continue
    try {
      const data = normalizePayload(JSON.parse(await readFile(p, "utf8")) as Record<string, unknown>)
      if (data.results.length) {
        invariantsCache = { data, cachedAt: Date.now() }
        return data
      }
    } catch {
      // vigane snapshot → proovi järgmist / fallback
    }
  }

  // (2) HOST-DEV FALLBACK: snapshot puudub, AGA skript olemas repo-juures → jooksuta live (dev-mugavus).
  const scriptPath = scriptLocation()
  if (scriptPath) {
    try {
      const { stdout } = await execFileAsync("node", [scriptPath, "--json"], {
        cwd: resolve(scriptPath, "..", ".."),
        maxBuffer: 16 * 1024 * 1024,
        timeout: 30_000, // hang-kaitse (security review 2026-04-20)
      })
      const data = normalizePayload(JSON.parse(stdout) as Record<string, unknown>)
      invariantsCache = { data, cachedAt: Date.now() }
      return data
    } catch {
      // kukkus → näita puudub-rida
    }
  }

  // (3) Ei snapshot EGA skript → selge WARN-rida (MITTE krahh). Konteineris normaalne, kui regen ununes.
  const data: InvariantsPayload = {
    generated_at: new Date().toISOString(),
    results: [
      {
        id: "SNAPSHOT",
        title: "Taxonomy-health snapshot puudub",
        severity: "WARN",
        pass: false,
        detail:
          "public/xl-admin/taxonomy-health.json puudub. Deploy regenereerib selle (coolify-deploy.sh " +
          "regen_taxonomy_health). Jooksuta uuesti deploy, või hostil: node scripts/check-taxonomy-invariants.mjs --json.",
      },
    ],
  }
  invariantsCache = { data, cachedAt: Date.now() }
  return data
}

/** Leia invariant-skript (ainult host-dev; konteineris puudub → null). */
function scriptLocation(): string | null {
  const candidates = [
    resolve(process.cwd(), "../scripts/check-taxonomy-invariants.mjs"),
    resolve(process.cwd(), "scripts/check-taxonomy-invariants.mjs"),
    "/opt/xlmarket-github/scripts/check-taxonomy-invariants.mjs",
  ]
  for (const p of candidates) {
    if (existsSync(p)) return p
  }
  return null
}

export default async function TaxonomyHealthPage() {
  const locale = await getAdminLocale()
  const dict = getTranslations(locale)
  const { generated_at, results } = await runInvariants()
  const critFails = results.filter((r) => !r.pass && r.severity === "CRIT").length
  const warnFails = results.filter((r) => !r.pass && r.severity === "WARN").length
  const passes = results.filter((r) => r.pass).length

  const overall = critFails > 0 ? "red" : warnFails > 0 ? "amber" : "green"
  const overallBg =
    overall === "green" ? "bg-emerald-50 border-emerald-200" : overall === "amber" ? "bg-amber-50 border-amber-200" : "bg-red-50 border-red-200"
  const overallText =
    overall === "green" ? "text-emerald-700" : overall === "amber" ? "text-amber-700" : "text-red-700"

  return (
    <div>
      <h1 className="text-2xl font-bold mb-2">{t(dict, "admin.taxonomyHealth.title")}</h1>
      <p className="text-sm text-[#64748B] mb-6">
        {t(dict, "admin.taxonomyHealth.generatedAt")} {new Date(generated_at).toLocaleString(intlLocale(locale))}
      </p>

      <div className={`rounded-lg border p-4 mb-8 ${overallBg}`}>
        <div className={`text-lg font-semibold ${overallText}`}>
          {overall === "green"
            ? t(dict, "admin.taxonomyHealth.allGreen")
            : overall === "amber"
              ? t(dict, "admin.taxonomyHealth.warnings")
              : t(dict, "admin.taxonomyHealth.criticalFailures")}
        </div>
        <div className="text-sm mt-1 text-[#1a1a2e]">
          {passes} {t(dict, "admin.taxonomyHealth.summaryPass")} · {warnFails} {t(dict, "admin.taxonomyHealth.summaryWarn")} · {critFails} {t(dict, "admin.taxonomyHealth.summaryCrit")}
        </div>
      </div>

      <table className="w-full text-sm bg-white rounded-lg shadow-sm overflow-hidden">
        <thead>
          <tr className="bg-[#F1F5F9] text-[#64748B] text-xs uppercase tracking-wider">
            <th className="text-left px-4 py-3 w-20">{t(dict, "admin.taxonomyHealth.colStatus")}</th>
            <th className="text-left px-4 py-3 w-20">{t(dict, "admin.taxonomyHealth.colId")}</th>
            <th className="text-left px-4 py-3">{t(dict, "admin.taxonomyHealth.colInvariant")}</th>
            <th className="text-left px-4 py-3 w-20">{t(dict, "admin.taxonomyHealth.colSev")}</th>
          </tr>
        </thead>
        <tbody>
          {results.map((r) => {
            const badge = r.pass
              ? "bg-emerald-100 text-emerald-700"
              : r.severity === "CRIT"
                ? "bg-red-100 text-red-700"
                : "bg-amber-100 text-amber-700"
            const label = r.pass
              ? t(dict, "admin.taxonomyHealth.badgePass")
              : r.severity === "CRIT"
                ? t(dict, "admin.taxonomyHealth.badgeFail")
                : t(dict, "admin.taxonomyHealth.badgeWarn")
            const title = r.id === "BOOTSTRAP" ? t(dict, "admin.taxonomyHealth.bootstrapFail") : r.title
            return (
              <tr key={r.id} className="border-t border-[#E2E8F0]">
                <td className="px-4 py-3">
                  <span className={`inline-block px-2 py-0.5 rounded text-xs font-semibold ${badge}`}>{label}</span>
                </td>
                <td className="px-4 py-3 font-mono text-xs text-[#64748B]">{r.id}</td>
                <td className="px-4 py-3">
                  <div className="font-medium text-[#1a1a2e]">{title}</div>
                  {r.detail && <div className="text-xs text-[#64748B] mt-1">{r.detail}</div>}
                </td>
                <td className="px-4 py-3 text-xs text-[#94A3B8]">{r.severity}</td>
              </tr>
            )
          })}
        </tbody>
      </table>

      <div className="mt-8 text-sm text-[#64748B]">
        <p className="mb-2">
          <strong>{t(dict, "admin.taxonomyHealth.rerunTitle")}</strong>
        </p>
        <pre className="bg-[#1a1a2e] text-[#E2E8F0] p-3 rounded text-xs overflow-x-auto">
          node scripts/check-taxonomy-invariants.mjs
        </pre>
        <p className="mt-3">
          {t(dict, "admin.taxonomyHealth.liveNote1")} <code className="bg-[#E2E8F0] px-1 rounded">TAXONOMY_HEALTH_LIVE=1</code> {t(dict, "admin.taxonomyHealth.liveNote2")}
        </p>
      </div>
    </div>
  )
}
