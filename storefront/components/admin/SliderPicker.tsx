"use client"

/**
 * SliderPicker — XL Admin avalehe tooteslaidri haldus (pin / exclude).
 *
 * Renderdub AINULT admin-sessiooniga (useAdmin). Otsib tooteid OTSE Meilist
 * (sama proxy kui ProductSlider), lubab:
 *   • PIN   — tõsta toode slaidri algusesse (järjekorras),
 *   • EXCLUDE — peita toode slaidrist jäädavalt.
 * Salvestab /api/admin/slider-config POST → backend xl_setting (DB SSoT, püsiv
 * üle redeploy'de). Handle on identiteet (sama kui ProductSlider pins/excludes).
 */

import { useEffect, useRef, useState } from "react"
import { useAdmin } from "./AdminProvider"

const MEILI_KEY =
  process.env.NEXT_PUBLIC_MEILI_KEY || process.env.NEXT_PUBLIC_MEILISEARCH_SEARCH_KEY || ""
const MEILI_BASE = process.env.NEXT_PUBLIC_MEILI_URL || "/meili"

interface Hit {
  id: string
  handle: string
  title?: string
  title_et?: string
  title_en_clean?: string
  title_en?: string
  thumbnail?: string | null
  eligible?: boolean
}

function hitTitle(h: Hit, locale: string): string {
  if (locale === "et" && h.title_et) return h.title_et
  return h.title_en_clean || h.title || h.title_en || h.handle
}

interface Props {
  locale: string
}

export default function SliderPicker({ locale }: Props) {
  const { isAdmin } = useAdmin()
  const [open, setOpen] = useState(false)
  const [pins, setPins] = useState<string[]>([])
  const [excludes, setExcludes] = useState<string[]>([])
  const [search, setSearch] = useState("")
  const [results, setResults] = useState<Hit[]>([])
  const [titleCache, setTitleCache] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Lae praegune seis, kui modaal avaneb.
  useEffect(() => {
    if (!open) return
    setError(null)
    setStatus(null)
    ;(async () => {
      try {
        const r = await fetch("/api/admin/slider-config", { credentials: "include" })
        const d = await r.json()
        if (!r.ok || !d.ok) throw new Error(d.error || `HTTP ${r.status}`)
        setPins(Array.isArray(d.slider_pins) ? d.slider_pins : [])
        setExcludes(Array.isArray(d.slider_excludes) ? d.slider_excludes : [])
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e))
      }
    })()
  }, [open])

  // Meili-otsing (debounce 250ms).
  useEffect(() => {
    if (!open) return
    if (searchTimer.current) clearTimeout(searchTimer.current)
    const q = search.trim()
    if (!q) {
      setResults([])
      return
    }
    searchTimer.current = setTimeout(async () => {
      try {
        const res = await fetch(`${MEILI_BASE}/indexes/products/search`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${MEILI_KEY}` },
          body: JSON.stringify({ q, limit: 12 }),
        })
        if (!res.ok) throw new Error(`Meili ${res.status}`)
        const data = await res.json()
        const hits = (data.hits ?? []) as Hit[]
        setResults(hits)
        setTitleCache((prev) => {
          const next = { ...prev }
          for (const h of hits) next[h.handle] = hitTitle(h, locale)
          return next
        })
      } catch {
        setResults([])
      }
    }, 250)
    return () => {
      if (searchTimer.current) clearTimeout(searchTimer.current)
    }
  }, [search, open, locale])

  async function persist(kind: "pins" | "excludes", handles: string[]) {
    setBusy(true)
    setError(null)
    setStatus(null)
    try {
      const r = await fetch("/api/admin/slider-config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ kind, handles }),
      })
      const d = await r.json()
      if (!r.ok || !d.ok) throw new Error(d.error || `HTTP ${r.status}`)
      setStatus(locale === "et" ? "Salvestatud ✓" : "Saved ✓")
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  function addPin(h: Hit) {
    if (pins.includes(h.handle)) return
    const next = [...pins, h.handle]
    setPins(next)
    setTitleCache((p) => ({ ...p, [h.handle]: hitTitle(h, locale) }))
    persist("pins", next)
  }
  function removePin(handle: string) {
    const next = pins.filter((x) => x !== handle)
    setPins(next)
    persist("pins", next)
  }
  function movePin(handle: string, dir: -1 | 1) {
    const i = pins.indexOf(handle)
    const j = i + dir
    if (i < 0 || j < 0 || j >= pins.length) return
    const next = [...pins]
    ;[next[i], next[j]] = [next[j], next[i]]
    setPins(next)
    persist("pins", next)
  }
  function addExclude(h: Hit) {
    if (excludes.includes(h.handle)) return
    const next = [...excludes, h.handle]
    setExcludes(next)
    setTitleCache((p) => ({ ...p, [h.handle]: hitTitle(h, locale) }))
    persist("excludes", next)
  }
  function removeExclude(handle: string) {
    const next = excludes.filter((x) => x !== handle)
    setExcludes(next)
    persist("excludes", next)
  }

  if (!isAdmin) return null

  const t = (et: string, en: string) => (locale === "et" ? et : en)
  const label = (handle: string) => titleCache[handle] || handle

  return (
    <div className="sp-admin">
      <button type="button" className="sp-admin-toggle" onClick={() => setOpen((v) => !v)}>
        {open ? t("Sulge slaidri-haldus", "Close slider admin") : t("⚙ Halda slaidrit", "⚙ Manage slider")}
      </button>

      {open && (
        <div className="sp-admin-panel" role="dialog" aria-label={t("Slaidri haldus", "Slider admin")}>
          {error && <div className="sp-admin-err">{error}</div>}
          {status && <div className="sp-admin-ok">{status}</div>}

          <div className="sp-admin-cols">
            {/* Pinnitud */}
            <div className="sp-admin-col">
              <h4>{t("Esiletõstetud (järjekorras)", "Pinned (ordered)")}</h4>
              {pins.length === 0 && <p className="sp-admin-empty">{t("Ükski toode pole pinnitud.", "No products pinned.")}</p>}
              <ul className="sp-admin-list">
                {pins.map((h, i) => (
                  <li key={h}>
                    <span className="sp-admin-name" title={h}>{label(h)}</span>
                    <span className="sp-admin-btns">
                      <button type="button" disabled={busy || i === 0} onClick={() => movePin(h, -1)} aria-label={t("Üles", "Up")}>↑</button>
                      <button type="button" disabled={busy || i === pins.length - 1} onClick={() => movePin(h, 1)} aria-label={t("Alla", "Down")}>↓</button>
                      <button type="button" disabled={busy} onClick={() => removePin(h)} aria-label={t("Eemalda", "Remove")}>✕</button>
                    </span>
                  </li>
                ))}
              </ul>
            </div>

            {/* Välistatud */}
            <div className="sp-admin-col">
              <h4>{t("Peidetud slaidrist", "Hidden from slider")}</h4>
              {excludes.length === 0 && <p className="sp-admin-empty">{t("Ükski toode pole peidetud.", "No products hidden.")}</p>}
              <ul className="sp-admin-list">
                {excludes.map((h) => (
                  <li key={h}>
                    <span className="sp-admin-name" title={h}>{label(h)}</span>
                    <span className="sp-admin-btns">
                      <button type="button" disabled={busy} onClick={() => removeExclude(h)} aria-label={t("Taasta", "Restore")}>↺</button>
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          </div>

          {/* Otsing */}
          <div className="sp-admin-search">
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t("Otsi toodet nime järgi…", "Search product by name…")}
            />
            {results.length > 0 && (
              <ul className="sp-admin-results">
                {results.map((h) => {
                  const pinned = pins.includes(h.handle)
                  const hidden = excludes.includes(h.handle)
                  return (
                    <li key={h.id}>
                      {h.thumbnail ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={h.thumbnail} alt="" className="sp-admin-thumb" loading="lazy" />
                      ) : (
                        <span className="sp-admin-thumb sp-admin-thumb-empty" aria-hidden="true" />
                      )}
                      <span className="sp-admin-name" title={h.handle}>
                        {hitTitle(h, locale)}
                        {h.eligible === false && <em className="sp-admin-ineligible"> {t("(ei kõlba: laost/pildita/sisuta)", "(ineligible)")}</em>}
                      </span>
                      <span className="sp-admin-btns">
                        <button type="button" disabled={busy || pinned} onClick={() => addPin(h)}>
                          {pinned ? t("Pinnitud", "Pinned") : t("Pin", "Pin")}
                        </button>
                        <button type="button" disabled={busy || hidden} onClick={() => addExclude(h)}>
                          {hidden ? t("Peidetud", "Hidden") : t("Peida", "Hide")}
                        </button>
                      </span>
                    </li>
                  )
                })}
              </ul>
            )}
          </div>

          <p className="sp-admin-hint">
            {t(
              "Pinnitud tooted kuvatakse esimesena antud järjekorras. Peidetud ei ilmu kunagi. Muu täidetakse automaatselt (päris-allahindlused + uusimad, kõlblikkuse-värav). Salvestub andmebaasi, püsib üle redeploy'de.",
              "Pinned products appear first in order. Hidden never appear. The rest is auto-filled (real discounts + newest, eligibility gate). Saved to the database, persists across redeploys.",
            )}
          </p>
        </div>
      )}

      <style>{styles}</style>
    </div>
  )
}

const styles = `
.sp-admin { max-width: 1280px; margin: 0 auto; padding: 0 16px; }
.sp-admin-toggle {
  font-size: 12px; font-weight: 600; color: #0b7d79; background: #f0fbfa;
  border: 1px solid #b6e3e0; border-radius: 8px; padding: 5px 10px; cursor: pointer;
}
.sp-admin-toggle:hover { background: #e0f5f3; }
.sp-admin-panel {
  margin-top: 10px; background: #fff; border: 1px solid #d8e0e4; border-radius: 12px;
  padding: 16px; box-shadow: 0 6px 24px rgba(15,27,45,.08);
}
.sp-admin-err { color: #b91c1c; background: #fef2f2; border: 1px solid #fecaca; border-radius: 8px; padding: 8px 10px; margin-bottom: 10px; font-size: 13px; }
.sp-admin-ok { color: #047857; background: #ecfdf5; border: 1px solid #a7f3d0; border-radius: 8px; padding: 8px 10px; margin-bottom: 10px; font-size: 13px; }
.sp-admin-cols { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; }
.sp-admin-col h4 { font-size: 13px; font-weight: 700; color: #1a1a2e; margin: 0 0 8px; }
.sp-admin-empty { font-size: 12px; color: #8a8f99; margin: 0; }
.sp-admin-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
.sp-admin-list li { display: flex; align-items: center; justify-content: space-between; gap: 8px; background: #f8fafb; border: 1px solid #e6e8ec; border-radius: 8px; padding: 6px 8px; }
.sp-admin-name { font-size: 12px; color: #1a1a2e; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 1; }
.sp-admin-ineligible { color: #b45309; font-style: italic; }
.sp-admin-btns { display: flex; gap: 4px; flex-shrink: 0; }
.sp-admin-btns button {
  font-size: 12px; border: 1px solid #d4d8de; background: #fff; border-radius: 6px;
  padding: 3px 7px; cursor: pointer; color: #334155;
}
.sp-admin-btns button:hover:not(:disabled) { background: #f0fbfa; border-color: #0b7d79; }
.sp-admin-btns button:disabled { opacity: .45; cursor: default; }
.sp-admin-search { margin-top: 14px; }
.sp-admin-search input {
  width: 100%; font-size: 14px; padding: 8px 12px; border: 1px solid #d4d8de;
  border-radius: 8px; box-sizing: border-box;
}
.sp-admin-results { list-style: none; margin: 8px 0 0; padding: 0; display: flex; flex-direction: column; gap: 6px; max-height: 320px; overflow-y: auto; }
.sp-admin-results li { display: flex; align-items: center; gap: 10px; border: 1px solid #e6e8ec; border-radius: 8px; padding: 6px 8px; }
.sp-admin-thumb { width: 36px; height: 36px; object-fit: contain; border-radius: 6px; background: #f4f5f7; flex-shrink: 0; }
.sp-admin-thumb-empty { background: #eef0f3; }
.sp-admin-hint { font-size: 11px; color: #8a8f99; margin: 12px 0 0; line-height: 1.5; }
@media (max-width: 640px) { .sp-admin-cols { grid-template-columns: 1fr; } }
`
