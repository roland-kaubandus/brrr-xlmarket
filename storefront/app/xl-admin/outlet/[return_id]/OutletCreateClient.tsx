"use client"

import { useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import {
  OUTLET_CONDITIONS,
  outletConditionRequiresDetail,
  type OutletConditionCode,
} from "@/lib/return-taxonomy"
import { suggestOutletPriceCents, isBelowCost } from "@/lib/outlet-pricing"
import type { Locale } from "@/lib/i18n"

interface SourceUnit {
  return_id: string
  order_id: string | null
  line_item_id: string | null
  original_sell_gross_cents: number | null
  original_cost_net_cents: number | null
  recv: number
  product_id: string | null
  product_meta: Record<string, any>
  product_title: string | null
  disposition_condition: string | null
  disposition_detail: string | null
}
export interface OutletPrefill {
  ok: boolean
  existing: {
    outlet_product_id: string
    sku: string
    condition: string
    listing_price_cents: number
    qty: number
    batch_id: string | null
  } | null
  source: SourceUnit | null
}

function eur(cents: number): string {
  return (cents / 100).toLocaleString("et-EE", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " €"
}

export default function OutletCreateClient({
  returnId,
  prefill,
  locale,
}: {
  returnId: string
  prefill: OutletPrefill
  locale: Locale
}) {
  const router = useRouter()
  const src = prefill.source
  const meta = src?.product_meta || {}

  const initCond = (
    OUTLET_CONDITIONS.some((c) => c.code === src?.disposition_condition) ? src?.disposition_condition : "avatud_pakend"
  ) as OutletConditionCode

  const [condition, setCondition] = useState<OutletConditionCode>(initCond)
  const [title, setTitle] = useState<string>(String(meta.title_et || src?.product_title || ""))
  const [titleEn, setTitleEn] = useState<string>(String(meta.title_en || meta.title_et || src?.product_title || ""))
  const [description, setDescription] = useState<string>(String(meta.description_et || ""))
  const [defect, setDefect] = useState<string>(String(src?.disposition_detail || ""))
  // hind EUR-stringina (vaba sisend); eeltäide = soovitushind seisundi järgi
  const origGross = src?.original_sell_gross_cents ?? 0
  const [priceEur, setPriceEur] = useState<string>(() => {
    const c = suggestOutletPriceCents(origGross, initCond)
    return c > 0 ? (c / 100).toFixed(2) : ""
  })
  const [extraReturns, setExtraReturns] = useState<string>("")
  const [photos, setPhotos] = useState<string[]>([])
  const [uploading, setUploading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [result, setResult] = useState<any | null>(null)

  const priceCents = useMemo(() => {
    const n = parseFloat(priceEur.replace(",", "."))
    return Number.isFinite(n) ? Math.round(n * 100) : 0
  }, [priceEur])

  const costNet = src?.original_cost_net_cents ?? 0
  const belowCost = priceCents > 0 && isBelowCost(priceCents, costNet, locale)
  const needDefect = outletConditionRequiresDetail(condition)

  // Kui admin vahetab seisundit → paku uus soovitushind (ei kirjuta üle, kui admin juba muutis? — lihtne: paku).
  function onConditionChange(next: OutletConditionCode) {
    setCondition(next)
    if (origGross > 0) {
      const c = suggestOutletPriceCents(origGross, next)
      setPriceEur(c > 0 ? (c / 100).toFixed(2) : "")
    }
  }

  async function onUpload(files: FileList | null) {
    if (!files || files.length === 0) return
    setErr(null)
    setUploading(true)
    try {
      const fd = new FormData()
      fd.append("ref", returnId)
      const slots = Math.max(0, 4 - photos.length)
      Array.from(files)
        .slice(0, slots)
        .forEach((f) => fd.append("photos", f))
      const r = await fetch("/api/admin/outlet-photo", { method: "POST", body: fd })
      const j = await r.json().catch(() => ({}))
      if (!r.ok || !j.ok) throw new Error(j.error || `Üleslaadimine ebaõnnestus (${r.status})`)
      if (Array.isArray(j.urls) && j.urls.length) setPhotos((p) => [...p, ...j.urls].slice(0, 4))
      if (Array.isArray(j.errors) && j.errors.length) setErr(j.errors.join("; "))
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Üleslaadimine ebaõnnestus")
    } finally {
      setUploading(false)
    }
  }

  async function onSubmit() {
    setErr(null)
    if (!title.trim()) return setErr("Pealkiri on kohustuslik")
    if (!(priceCents > 0)) return setErr("Hind peab olema > 0")
    if (needDefect && !defect.trim()) return setErr("Puuduste kirjeldus on kohustuslik (kasutatud/defektiga toode)")

    const extra = extraReturns
      .split(/[,\s]+/)
      .map((s) => s.trim())
      .filter(Boolean)
    const returnIds = Array.from(new Set([returnId, ...extra]))

    setBusy(true)
    try {
      const r = await fetch("/api/admin/outlet-listing", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          return_ids: returnIds,
          condition,
          listing_price_cents: priceCents,
          title: title.trim(),
          title_en: titleEn.trim() || title.trim(),
          description,
          defect_description: defect.trim(),
          photos,
        }),
      })
      const j = await r.json().catch(() => ({}))
      if (!r.ok || !j.ok) throw new Error(j.error || `Loomine ebaõnnestus (${r.status})`)
      setResult(j)
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Loomine ebaõnnestus")
    } finally {
      setBusy(false)
    }
  }

  async function onUndo(pid: string) {
    if (!confirm("Tühista see Outlet-kuulutus? Toode eemaldatakse poest.")) return
    setBusy(true)
    setErr(null)
    try {
      const r = await fetch("/api/admin/outlet-listing", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "undo", outlet_product_id: pid }),
      })
      const j = await r.json().catch(() => ({}))
      if (!r.ok || !j.ok) throw new Error(j.error || `Tühistamine ebaõnnestus (${r.status})`)
      setResult(null)
      router.refresh()
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Tühistamine ebaõnnestus")
    } finally {
      setBusy(false)
    }
  }

  // Juba olemas → ära lase uuesti luua
  if (prefill.existing) {
    const ex = prefill.existing
    return (
      <div className="rounded-xl border border-amber-200 bg-amber-50 p-5">
        <h2 className="text-lg font-bold mb-2">Sellel tagastusel on juba Outlet-kuulutus</h2>
        <dl className="text-sm text-slate-700 space-y-1">
          <div>SKU: <span className="font-mono">{ex.sku}</span></div>
          <div>Hind: {eur(ex.listing_price_cents)}</div>
          <div>Kogus: {ex.qty} tk</div>
          {ex.batch_id && <div>Partii: <span className="font-mono">{ex.batch_id}</span></div>}
        </dl>
        <div className="mt-4 flex gap-3">
          <a
            href={`/${locale}/toode/${ex.outlet_product_id}`}
            className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            Vaata toodet
          </a>
          <button
            onClick={() => onUndo(ex.outlet_product_id)}
            disabled={busy}
            className="rounded-md border border-red-300 bg-white px-3 py-1.5 text-sm font-medium text-red-700 hover:bg-red-50 disabled:opacity-50"
          >
            {busy ? "…" : "↶ Tühista kuulutus"}
          </button>
        </div>
        {err && <div className="mt-3 rounded-md border border-red-200 bg-red-50 p-2 text-sm text-red-700">{err}</div>}
      </div>
    )
  }

  // Loodud → tulemus + undo
  if (result?.ok) {
    return (
      <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-5">
        <h2 className="text-lg font-bold mb-2 text-emerald-800">✓ Outlet-kuulutus loodud</h2>
        <dl className="text-sm text-slate-700 space-y-1">
          <div>SKU: <span className="font-mono">{result.sku}</span></div>
          <div>Hind: {eur(result.listing_price_cents)}</div>
          <div>Kogus: {result.qty} tk</div>
          {result.batch_id && <div>Partii: <span className="font-mono">{result.batch_id}</span></div>}
        </dl>
        <p className="mt-3 text-xs text-slate-500">
          Toode on avaldatud. Otsingus/kategoorias ilmub pärast järgmist Meili-reindeksit (öine või käsitsi).
        </p>
        <div className="mt-4 flex gap-3">
          <a
            href={`/${locale}/toode/${result.handle}`}
            className="rounded-md bg-[#0b7d79] px-3 py-1.5 text-sm font-semibold text-white hover:bg-[#095f5c]"
          >
            Vaata toodet
          </a>
          <button
            onClick={() => onUndo(result.outlet_product_id)}
            disabled={busy}
            className="rounded-md border border-red-300 bg-white px-3 py-1.5 text-sm font-medium text-red-700 hover:bg-red-50 disabled:opacity-50"
          >
            {busy ? "…" : "↶ Tühista"}
          </button>
        </div>
        {err && <div className="mt-3 rounded-md border border-red-200 bg-red-50 p-2 text-sm text-red-700">{err}</div>}
      </div>
    )
  }

  return (
    <div className="space-y-5">
      {/* Allikas */}
      <section className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm">
        <h2 className="font-semibold mb-2">Allikas</h2>
        <div className="text-slate-700">{src?.product_title || "(tundmatu toode)"}</div>
        <div className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-xs text-slate-500">
          <span>Tagastus: <span className="font-mono">{returnId}</span></span>
          {src?.order_id && <span>Tellimus: <span className="font-mono">{src.order_id}</span></span>}
          <span>Vastu võetud: {src?.recv ?? 1} tk</span>
          {origGross > 0 && <span>Algne müügihind: {eur(origGross)}</span>}
          {costNet > 0 && <span>Meie ostuhind (neto): {eur(costNet)}</span>}
        </div>
      </section>

      {/* Seisund */}
      <section>
        <label className="block text-sm font-semibold mb-2">Seisund (ämber)</label>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {OUTLET_CONDITIONS.map((c) => (
            <button
              key={c.code}
              type="button"
              onClick={() => onConditionChange(c.code)}
              className={`rounded-lg border px-3 py-2 text-sm text-left ${
                condition === c.code
                  ? "border-[#0b7d79] bg-[#0b7d79]/10 font-semibold text-[#095f5c]"
                  : "border-slate-200 bg-white text-slate-700 hover:border-slate-300"
              }`}
            >
              {c.et}
              <span className="block text-[11px] font-normal text-slate-400">soovitus −{c.suggest_discount_pct}%</span>
            </button>
          ))}
        </div>
      </section>

      {/* Pealkiri */}
      <section className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className="block text-sm font-semibold mb-1">Pealkiri (ET)</label>
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
            placeholder="Toote nimi"
          />
        </div>
        <div>
          <label className="block text-sm font-semibold mb-1">Pealkiri (EN)</label>
          <input
            value={titleEn}
            onChange={(e) => setTitleEn(e.target.value)}
            className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
            placeholder="Product name"
          />
        </div>
      </section>

      {/* Hind */}
      <section>
        <label className="block text-sm font-semibold mb-1">Hind (€, KM sees)</label>
        <div className="flex items-center gap-3">
          <input
            value={priceEur}
            onChange={(e) => setPriceEur(e.target.value)}
            inputMode="decimal"
            className="w-40 rounded-md border border-slate-300 px-3 py-2 text-sm"
            placeholder="0.00"
          />
          <span className="text-xs text-slate-400">Vaba hind — % on ainult soovitus-eeltäide.</span>
        </div>
        {belowCost && (
          <div className="mt-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-800">
            ⚠ Hind on ALLA meie ostuhinna ({eur(costNet)} neto). See on lubatud, aga müük on kahjumis.
          </div>
        )}
      </section>

      {/* Puuduste kirjeldus */}
      <section>
        <label className="block text-sm font-semibold mb-1">
          Puuduste / seisundi kirjeldus {needDefect ? <span className="text-red-600">*</span> : <span className="text-slate-400">(valikuline)</span>}
        </label>
        <textarea
          value={defect}
          onChange={(e) => setDefect(e.target.value)}
          rows={3}
          className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
          placeholder={needDefect ? "Kirjelda puudused selgelt — klient peab neid nägema" : "Nt pakend avatud, toode kasutamata"}
        />
        <p className="mt-1 text-xs text-slate-400">
          Kuvatakse tootelehel. Seadusjärgne taganemine/pretensioon kehtib tavapäraselt, v.a kirjeldatud puudused.
        </p>
      </section>

      {/* Kirjeldus */}
      <section>
        <label className="block text-sm font-semibold mb-1">Kirjeldus (valikuline)</label>
        <textarea
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          rows={3}
          className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
          placeholder="Toote kirjeldus"
        />
      </section>

      {/* Fotod */}
      <section>
        <label className="block text-sm font-semibold mb-1">Fotod (kuni 4)</label>
        <div className="flex flex-wrap items-center gap-3">
          {photos.map((u) => (
            <div key={u} className="relative">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={u} alt="" className="h-20 w-20 rounded-md border border-slate-200 object-cover" />
              <button
                type="button"
                onClick={() => setPhotos((p) => p.filter((x) => x !== u))}
                className="absolute -right-2 -top-2 flex h-5 w-5 items-center justify-center rounded-full bg-red-600 text-xs text-white"
                title="Eemalda"
              >
                ×
              </button>
            </div>
          ))}
          {photos.length < 4 && (
            <label className="flex h-20 w-20 cursor-pointer items-center justify-center rounded-md border border-dashed border-slate-300 text-xs text-slate-400 hover:border-slate-400">
              {uploading ? "…" : "+ Lisa"}
              <input type="file" accept="image/*" multiple className="hidden" onChange={(e) => onUpload(e.target.files)} />
            </label>
          )}
        </div>
      </section>

      {/* Partii */}
      <section>
        <label className="block text-sm font-semibold mb-1">Lisa partiisse (valikuline)</label>
        <input
          value={extraReturns}
          onChange={(e) => setExtraReturns(e.target.value)}
          className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
          placeholder="Lisa teiste tagastuste ID-d (komaga eraldatud) — sama toode, üks kuulutus, kogus liidetakse"
        />
      </section>

      {err && <div className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700">{err}</div>}

      <div className="flex gap-3 pt-2">
        <button
          onClick={onSubmit}
          disabled={busy || uploading}
          className="rounded-md bg-[#0b7d79] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#095f5c] disabled:opacity-50"
        >
          {busy ? "Loon…" : "Loo Outlet-kuulutus"}
        </button>
      </div>
    </div>
  )
}
