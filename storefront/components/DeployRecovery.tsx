"use client"

import { useEffect } from "react"

/**
 * DeployRecovery — cutover-kriitiline (Tarmo 2027-01-01).
 *
 * PROBLEEM: iga deploy (Coolify recreate) pöörab `_next/static/chunks/*` sisu-räsisid ja
 * KUSTUTAB vanad chunkid (vana konteiner kaob). Klient, kellel on tab lahti üle deploy'd,
 * teeb kliendipoolse navigatsiooni → Next.js router süstib vana build-manifesti järgi
 * CSS/JS-chunk-lingi, mis enam ei eksisteeri → 404 → leht renderdub ILMA CSS-ita
 * (stiilitu, "ebanormaalselt suur") või JS-chunk ei lae. See tabab PÄRIS kliente IGAL deploy'l.
 *
 * LAHENDUS (isetervenev, HARD #6): püüa asset-404 (capture-faasis resource-error) ja
 * webpack ChunkLoadError → tee ÜKS kõva reload. Kuna kogu HTML on `no-store`
 * (middleware.ts), toob reload värske HTML-i, mis viitab ELUSATELE chunkidele → parandatud.
 *
 * Reload-loop kaitse: max 1 reload 30s aknas (sessionStorage). Kui pärast reloadi chunk
 * ikka 404 (ei tohiks — värske HTML), EI lähe lõputusse tsüklisse.
 */
export default function DeployRecovery() {
  useEffect(() => {
    const KEY = "xlm_deploy_reloaded_at"
    const WINDOW_MS = 30_000

    const reloadOnce = () => {
      try {
        const last = Number(sessionStorage.getItem(KEY) || "0")
        if (Date.now() - last < WINDOW_MS) return // juba äsja reloaditud → väldi tsüklit
        sessionStorage.setItem(KEY, String(Date.now()))
      } catch {
        // sessionStorage puudub (private mode vms) → luba siiski üks reload
      }
      window.location.reload()
    }

    // Resource-error (CSS/JS-chunk 404) — fire'ub ainult capture-faasis (ei bubble'i).
    const onError = (e: Event) => {
      const el = e.target as HTMLElement | null
      if (!el) return
      const tag = el.tagName
      if (tag !== "LINK" && tag !== "SCRIPT") return
      const url =
        (el as HTMLLinkElement).href || (el as HTMLScriptElement).src || ""
      if (url.includes("/_next/static/")) reloadOnce()
    }

    // webpack ChunkLoadError (dünaamiline import kukub) → unhandledrejection.
    const onRejection = (e: PromiseRejectionEvent) => {
      const r: any = e?.reason
      const msg = String((r && (r.name || r.message)) || r || "")
      if (/ChunkLoadError|Loading (?:CSS )?chunk \d+ failed/i.test(msg)) reloadOnce()
    }

    window.addEventListener("error", onError, true) // capture = resource-error'id
    window.addEventListener("unhandledrejection", onRejection)
    return () => {
      window.removeEventListener("error", onError, true)
      window.removeEventListener("unhandledrejection", onRejection)
    }
  }, [])

  return null
}
