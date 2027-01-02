"use client"

/**
 * OrderDetailClient — tellimuse detail + tegevused (B.6 samm 2).
 *
 * Kuvab: read tooteread (tarnija/SKU/kulu/marginaal rikastusega), tarneaadress, tagastused.
 * Tegevused (rolli-väravaga, proxy POST route'id, B.5 tegevuslogi backendis):
 *   - Dispatch (admin|ladu) → /api/admin/orders/dispatch
 *   - Tagastuse linnukesed vastab/seisukord (admin|müük) → /api/admin/orders/return-review
 *   - "saabus" = Medusa native received_at, LUGEMINE (vastuvõtt toimub Medusa /app-is).
 */
import { useState, useEffect, useCallback } from "react"
import { FailedRefundRow, type FailedRefund } from "@/components/admin/FailedRefundResolve"
import {
  StatusPill,
  paymentLabel,
  fulfillmentLabel,
  returnLabel,
} from "@/components/admin/order-status"
import {
  RETURN_REASONS,
  DISPOSITIONS,
  OUTLET_CONDITIONS,
  type ReturnReasonCode,
  type DispositionCode,
  type OutletConditionCode,
} from "@/lib/return-taxonomy"
import { SUPPLIER_RETURN_STATUSES } from "@/lib/supplier-return-taxonomy"
import { getProductTitle } from "@/lib/meilisearch"
import type { Locale } from "@/lib/i18n"
import { adminDate, adminDateTimeFull } from "@/lib/admin-format"
import { intlLocaleOf, localeProfile } from "@/lib/locale-profile"

type Role = "admin" | "ladu" | "müük"

// ET nimi, mida klient poes näeb (SSoT getProductTitle). Originaal + SKU jäävad hõljukisse.
// title_et / title_en_clean tulevad xl-order-enrich rikastusest (product.metadata).
function displayTitle(it: any, enrich: Record<string, any>, locale: Locale): string {
  const en = enrich[it.variant_id] || {}
  return getProductTitle(
    { title_et: en.title_et ?? undefined, title_en_clean: en.title_en_clean ?? undefined, title: it.title },
    locale,
  )
}

function origHint(it: any, enrich: Record<string, any>): string {
  const en = enrich[it.variant_id] || {}
  const sku = en.supplier_sku || it.variant_sku
  return it.title + (sku ? " · " + sku : "")
}

const EUR_FMT = new Intl.NumberFormat(intlLocaleOf("et"), {
  style: "currency",
  currency: localeProfile("et").currency.code,
  useGrouping: true,
})

// Medusa summad on SENTIDES (minorühik) → jaga 100-ga.
function eur(cents: number | null | undefined): string {
  if (cents == null || Number.isNaN(cents)) return "—"
  return EUR_FMT.format(cents / 100)
}

// Rikastuse kulu (deriveCostMargin.cost_net) on juba EURODES → ÄRA jaga.
function eurFromEuros(euros: number | null | undefined): string {
  if (euros == null || Number.isNaN(euros)) return "—"
  return EUR_FMT.format(euros)
}

function pct(v: number | null | undefined): string {
  if (v == null || Number.isNaN(v)) return "—"
  return `${(v * 100).toFixed(1)} %`
}

// Kulu päritolu-märk (Tarmo 2026-12-24): ⤓ feed-hind · ✓ arvelt · ≈ hinnang.
// cost_source (migration 024): invoice → ✓ (päris ostuhind arvelt); feed → ⤓ (tarnija feed'i päris
// ostuhind tellimuse hetkel); muu (stored/derived/ambiguous/unknown või vana tuletus) → ≈ hinnang.
function costMark(en: any): { sym: string; cls: string; title: string } | null {
  if (!en || en.cost_net == null) return null
  const src = en.cost_source
  if (src === "invoice") return { sym: "✓", cls: "text-emerald-600", title: "Tegelik ostuhind arvelt" }
  if (src === "feed") return { sym: "⤓", cls: "text-emerald-500", title: "Tarnija feed'i päris ostuhind (tellimuse hetkel)" }
  return { sym: "≈", cls: "text-slate-400", title: "Hinnang — tagasiarvutus müügihinnast" }
}

export default function OrderDetailClient({
  order,
  enrich,
  orderMargin = null,
  returns,
  reviews,
  reasons,
  photoCount = 0,
  failedRefunds = [],
  role,
  locale,
}: {
  order: any
  enrich: Record<string, any>
  orderMargin?: {
    vat_rate: number
    lines_net_margin_cents: number
    supplier_shipping_cents: number
    supplier_shipping_estimated: boolean
    supplier_shipping_source: "invoice" | "estimate" | "mixed" | "none"
    supplier_shipping_per_supplier: { slug: string; cents: number; estimated: boolean; source: string }[]
  } | null
  returns: any[]
  reviews: Record<string, any>
  reasons?: Record<string, any>
  photoCount?: number
  failedRefunds?: FailedRefund[]
  role: Role
  locale: Locale
}) {
  const canDispatch = role === "admin" || role === "ladu"
  const canReview = role === "admin" || role === "müük"
  const canCreateReturn = role === "admin" || role === "müük"
  const canReceive = role === "admin" || role === "ladu"
  const canInvoice = role === "admin" || role === "müük"

  const [msg, setMsg] = useState<{ tone: "ok" | "err"; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [reviewState, setReviewState] = useState<Record<string, any>>(reviews || {})
  // Ebaõnnestunud tagastusmaksed (Lahenda) — lokaalne, et pärast lahendust rida kaoks ilma reload'ita.
  const [failedRefundsState, setFailedRefundsState] = useState<FailedRefund[]>(failedRefunds || [])
  // Tagastused on LOKAALSES olekus, et "Märgi saabunuks" värskendaks näidiku + avaks otsused
  // KOHE ilma lehe-reload'ita (Tarmo 2026-12-23: received_at jäi vananenud proppi → näidik lukus).
  const [returnsState, setReturnsState] = useState<any[]>(returns || [])

  // "Loo tagastus" modal
  const [showCreate, setShowCreate] = useState(false)
  const [createQty, setCreateQty] = useState<Record<string, number>>({})
  const [createReasonCode, setCreateReasonCode] = useState<ReturnReasonCode | "">("")
  const [createReasonDetail, setCreateReasonDetail] = useState("")

  // Kauba saatus (dispositsioon) per-tagastus — part 3
  const [dispCode, setDispCode] = useState<Record<string, DispositionCode | "">>({})
  const [dispCondition, setDispCondition] = useState<Record<string, OutletConditionCode | "">>({})

  // Kliendi tagastuse fotod (PRIVAATNE bucket, signeeritud URL) — laisk-laadimine nupust,
  // et ajutisi URL-e ei genereerita iga tellimuse-vaate juures.
  const [photos, setPhotos] = useState<Array<{ url: string | null; content_type?: string; created_at?: string }> | null>(null)
  const [photosBusy, setPhotosBusy] = useState(false)
  const [photosMsg, setPhotosMsg] = useState<string | null>(null)

  async function loadPhotos() {
    if (photosBusy) return
    setPhotosBusy(true)
    setPhotosMsg(null)
    try {
      const res = await fetch(`/api/admin/orders/return-photos?order_id=${encodeURIComponent(order.id)}`)
      const j = await res.json()
      if (!res.ok || !j.ok) throw new Error(j.error || `HTTP ${res.status}`)
      setPhotos(j.photos || [])
      if (!(j.photos || []).length) setPhotosMsg(j.storage_disabled ? "Fotode hoidla pole seadistatud." : "Fotosid pole.")
    } catch (e) {
      setPhotosMsg(e instanceof Error ? e.message : "Fotode laadimine ebaõnnestus")
    } finally {
      setPhotosBusy(false)
    }
  }

  const items: any[] = order.items || []
  const fulfillments: any[] = (order.fulfillments || []).filter((f: any) => !f.canceled_at)
  const allFulfilled = order.fulfillment_status === "fulfilled" || order.fulfillment_status === "shipped" || order.fulfillment_status === "delivered"

  async function doDispatch() {
    if (!canDispatch || busy) return
    if (!confirm(`Väljasta tellimus #${order.display_id}? Kliendile saadetakse saatmise e-kiri.`)) return
    setBusy(true)
    setMsg(null)
    try {
      const res = await fetch("/api/admin/orders/dispatch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ order_id: order.id }),
      })
      const j = await res.json()
      if (!res.ok || !j.ok) throw new Error(j.error || `HTTP ${res.status}`)
      setMsg({ tone: "ok", text: "Väljastatud. Laadi leht uuesti seisundi värskenduseks." })
    } catch (e) {
      setMsg({ tone: "err", text: e instanceof Error ? e.message : "Väljastus ebaõnnestus" })
    } finally {
      setBusy(false)
    }
  }

  async function saveReview(
    returnId: string,
    patch: {
      matches?: boolean
      condition_ok?: boolean
      note?: string
      disposition?: DispositionCode
      disposition_condition?: OutletConditionCode
      disposition_detail?: string
    }
  ) {
    if (!canReview || busy) return
    setBusy(true)
    setMsg(null)
    try {
      const res = await fetch("/api/admin/orders/return-review", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ return_id: returnId, order_id: order.id, ...patch }),
      })
      const j = await res.json()
      if (!res.ok || !j.ok) throw new Error(j.error || `HTTP ${res.status}`)
      setReviewState((s) => ({ ...s, [returnId]: { ...(s[returnId] || {}), ...patch } }))
      setMsg({ tone: "ok", text: "Ülevaatus salvestatud." })
    } catch (e) {
      setMsg({ tone: "err", text: e instanceof Error ? e.message : "Salvestus ebaõnnestus" })
    } finally {
      setBusy(false)
    }
  }

  // Kauba saatuse (dispositsioon) salvestus — eraldi nupp vastuvõtu-sammus.
  async function saveDisposition(returnId: string) {
    const code = dispCode[returnId] || ""
    if (!code) {
      setMsg({ tone: "err", text: "Vali kauba saatus." })
      return
    }
    const dispDef = DISPOSITIONS.find((d) => d.code === code)
    const cond = dispCondition[returnId] || ""
    if (dispDef?.requires_condition && !cond) {
      setMsg({ tone: "err", text: "Outlet nõuab seisukorda (avatud pakend / kasutatud / kahjustatud)." })
      return
    }
    await saveReview(returnId, {
      disposition: code,
      ...(cond ? { disposition_condition: cond } : {}),
    })
  }

  async function doCreateReturn() {
    if (!canCreateReturn || busy) return
    const chosen = items
      .map((it) => ({ id: it.id, quantity: Number(createQty[it.id] || 0) }))
      .filter((x) => x.quantity > 0)
    if (!chosen.length) {
      setMsg({ tone: "err", text: "Vali vähemalt üks toode ja kogus." })
      return
    }
    // Part 2: põhjus on KOHUSTUSLIK.
    if (!createReasonCode) {
      setMsg({ tone: "err", text: "Vali tagastuse põhjus." })
      return
    }
    const reasonDef = RETURN_REASONS.find((r) => r.code === createReasonCode)
    if (reasonDef?.requires_detail && !createReasonDetail.trim()) {
      setMsg({ tone: "err", text: "Põhjus 'Muu' nõuab selgitust." })
      return
    }
    setBusy(true)
    setMsg(null)
    try {
      const res = await fetch("/api/admin/orders/create-return", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          order_id: order.id,
          items: chosen.map((c) => ({ ...c, note: createReasonDetail || undefined })),
          note: createReasonDetail || undefined,
          reason_code: createReasonCode,
          reason_detail: createReasonDetail || null,
        }),
      })
      const j = await res.json()
      if (!res.ok || !j.ok) throw new Error(j.error || `HTTP ${res.status}`)
      setShowCreate(false)
      setCreateQty({})
      setCreateReasonCode("")
      setCreateReasonDetail("")
      setMsg({ tone: "ok", text: "Tagastus loodud. Laadi leht uuesti, et see nimekirjas näha." })
    } catch (e) {
      setMsg({ tone: "err", text: e instanceof Error ? e.message : "Tagastuse loomine ebaõnnestus" })
    } finally {
      setBusy(false)
    }
  }

  async function doReceive(r: any) {
    if (!canReceive || busy) return
    const recvItems = (r.items || [])
      .map((ri: any) => ({ id: ri.item_id, quantity: Number(ri.quantity || 0) }))
      .filter((x: any) => x.id && x.quantity > 0)
    if (!recvItems.length) {
      setMsg({ tone: "err", text: "Tagastusel pole vastuvõetavaid tooteridu." })
      return
    }
    if (!confirm(`Märgi tagastus saabunuks? Kliendile koostatakse kreeditarve ja saadetakse e-kiri.`)) return
    setBusy(true)
    setMsg(null)
    try {
      const res = await fetch("/api/admin/orders/receive-return", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ return_id: r.id, order_id: order.id, items: recvItems }),
      })
      const j = await res.json()
      if (!res.ok || !j.ok) throw new Error(j.error || `HTTP ${res.status}`)
      // Värskenda LOKAALSELT: näidik → "Saabunud" + otsused avanevad KOHE (ilma reload'ita).
      const recvAt = j.received_at || new Date().toISOString()
      setReturnsState((list) =>
        list.map((x) => (x.id === r.id ? { ...x, received_at: recvAt, status: "received" } : x))
      )
      setMsg({
        tone: "ok",
        text: j.credit_note_event === false
          ? "Saabunuks märgitud, kuid kreeditarve-sündmus ebaõnnestus (vt Telegram)."
          : "Saabunuks märgitud. Kreeditarve + e-kiri kliendile.",
      })
    } catch (e) {
      setMsg({ tone: "err", text: e instanceof Error ? e.message : "Vastuvõtt ebaõnnestus" })
    } finally {
      setBusy(false)
    }
  }

  const pay = paymentLabel(order.payment_status)
  const ful = fulfillmentLabel(order.fulfillment_status)
  const addr = order.shipping_address

  return (
    <div className="space-y-6">
      {/* Päis */}
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-xl font-bold">Tellimus #{order.display_id}</h1>
        <StatusPill {...pay} />
        <StatusPill {...ful} />
        <span className="text-sm text-slate-500">
          {adminDateTimeFull(order.created_at)}
        </span>
      </div>

      {msg && (
        <div
          className={`rounded border p-3 text-sm ${
            msg.tone === "ok"
              ? "border-emerald-300 bg-emerald-50 text-emerald-800"
              : "border-red-300 bg-red-50 text-red-800"
          }`}
        >
          {msg.text}
        </div>
      )}

      {failedRefundsState.length > 0 && (
        <div className="rounded border border-red-300 bg-red-50 p-4">
          <h2 className="mb-1 font-semibold text-red-800">
            Ebaõnnestunud tagastusmaksed — lahenda käsitsi
          </h2>
          <p className="mb-3 text-sm text-red-700">
            Automaatne tagastusmakse ebaõnnestus. Kui raha on kliendile käsitsi
            tagastatud (pangaülekanne), märgi see siin lahendatuks.
          </p>
          <div className="space-y-2">
            {failedRefundsState.map((rf) => (
              <FailedRefundRow
                key={rf.id}
                refund={rf}
                currency={order.currency_code || "EUR"}
                onResolved={() =>
                  setFailedRefundsState((prev) => prev.filter((x) => x.id !== rf.id))
                }
              />
            ))}
          </div>
        </div>
      )}

      <div className="grid gap-6 md:grid-cols-3">
        {/* Klient + aadress */}
        <div className="rounded border border-slate-200 bg-white p-4 text-sm">
          <h2 className="font-semibold mb-2">Klient</h2>
          <div className="text-slate-700">{order.email}</div>
          {addr && (
            <div className="mt-2 text-slate-600 leading-relaxed">
              {[addr.first_name, addr.last_name].filter(Boolean).join(" ")}
              <br />
              {addr.address_1}
              <br />
              {[addr.postal_code, addr.city].filter(Boolean).join(" ")}
              {addr.country_code ? ` (${addr.country_code.toUpperCase()})` : ""}
              {addr.phone && (
                <>
                  <br />
                  tel {addr.phone}
                </>
              )}
            </div>
          )}
          {/* B2B ettevõtte-ostja + andmete kontrolli staatus (VIES/äriregister). KM-i EI mõjuta — kõigile 24%. */}
          {order.metadata?.company_name && (
            <div className="mt-3 border-t border-slate-100 pt-2 text-slate-600 leading-relaxed">
              <div className="font-medium text-slate-700">{order.metadata.company_name}</div>
              {order.metadata.company_reg && <div>Reg: {order.metadata.company_reg}</div>}
              {order.metadata.company_vat && <div>KMKR: {order.metadata.company_vat}</div>}
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {order.metadata.b2b_check_status === "verified" ? (
                  <span className="inline-block rounded px-1.5 py-0.5 text-[11px] border bg-emerald-50 text-emerald-700 border-emerald-200">✓ Andmed kontrollitud</span>
                ) : order.metadata.b2b_check_status === "invalid" ? (
                  <span className="inline-block rounded px-1.5 py-0.5 text-[11px] border bg-red-50 text-red-700 border-red-200">Andmed VIGASED (VIES/äriregister)</span>
                ) : (
                  <span className="inline-block rounded px-1.5 py-0.5 text-[11px] border bg-amber-50 text-amber-700 border-amber-200">⚠ Andmed kontrollimata</span>
                )}
                {order.metadata.company_name_source === "ariregister" && (
                  <span className="inline-block rounded px-1.5 py-0.5 text-[11px] border bg-slate-50 text-slate-500 border-slate-200">nimi äriregistrist</span>
                )}
                {order.metadata.company_vat_vies === "valid" && (
                  <span className="inline-block rounded px-1.5 py-0.5 text-[11px] border bg-slate-50 text-slate-500 border-slate-200">KMKR VIES ✓</span>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Summad */}
        <div className="rounded border border-slate-200 bg-white p-4 text-sm">
          <h2 className="font-semibold mb-2">Summad</h2>
          <dl className="space-y-1">
            <div className="flex justify-between">
              <dt className="text-slate-500">Tooted</dt>
              <dd className="tabular-nums">{eur(order.item_total)}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-slate-500">Tarne</dt>
              <dd className="tabular-nums">{eur(order.shipping_total)}</dd>
            </div>
            <div className="flex justify-between border-t border-slate-100 pt-1 font-semibold">
              <dt>Kokku (KM sees)</dt>
              <dd className="tabular-nums">{eur(order.total)}</dd>
            </div>
          </dl>
          {orderMargin && (() => {
            const vat = orderMargin.vat_rate
            const custShipNet = Math.round((order.shipping_total || 0) / (1 + vat / 100))
            const netMargin =
              orderMargin.lines_net_margin_cents + custShipNet - orderMargin.supplier_shipping_cents
            const src = orderMargin.supplier_shipping_source
            const shipMark = src === "invoice" ? "✓ arve" : src === "none" ? "" : "≈ hinnang"
            const loss = netMargin < 0
            return (
              <dl className="mt-3 space-y-1 border-t border-slate-200 pt-3">
                <div className="flex justify-between">
                  <dt className="text-slate-500">Ridade neto-marginaal</dt>
                  <dd className="tabular-nums">{eur(orderMargin.lines_net_margin_cents)}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-slate-500">+ Kliendi tarne (neto)</dt>
                  <dd className="tabular-nums">{eur(custShipNet)}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-slate-500">
                    − Tarnija tarnekulu{shipMark ? <span className="ml-1 text-[11px] text-slate-400">{shipMark}</span> : null}
                  </dt>
                  <dd className="tabular-nums">{eur(orderMargin.supplier_shipping_cents)}</dd>
                </div>
                <div
                  className={`flex justify-between border-t border-slate-100 pt-1 font-semibold ${loss ? "text-rose-600" : "text-emerald-700"}`}
                >
                  <dt>= Tellimuse marginaal (tarnega)</dt>
                  <dd className="tabular-nums">{eur(netMargin)}</dd>
                </div>
              </dl>
            )
          })()}
        </div>

        {/* Väljastus */}
        <div className="rounded border border-slate-200 bg-white p-4 text-sm">
          <h2 className="font-semibold mb-2">Väljastus</h2>
          {order.shipping_methods?.[0]?.name && (
            <div className="text-slate-600 mb-2">{order.shipping_methods[0].name}</div>
          )}
          {fulfillments.length > 0 ? (
            <ul className="text-slate-600 space-y-1">
              {fulfillments.map((f) => (
                <li key={f.id}>
                  {f.shipped_at
                    ? `Saadetud ${adminDate(f.shipped_at)}`
                    : f.packed_at
                      ? `${allFulfilled ? "Väljastatud" : "Pakitud"} ${adminDate(f.packed_at)}`
                      : "Loodud"}
                </li>
              ))}
            </ul>
          ) : (
            <div className="text-slate-500">Väljastamata</div>
          )}
          {canDispatch && !allFulfilled && (
            <button
              onClick={doDispatch}
              disabled={busy}
              className="mt-3 rounded bg-[#0b7d79] px-3 py-1.5 text-white text-sm font-medium hover:bg-[#09645f] disabled:opacity-50"
            >
              {busy ? "Väljastan…" : "Märgi täielikult väljastatuks"}
            </button>
          )}
        </div>
      </div>

      {/* Jälgimiskoodid / pakid (Moodul 2) */}
      <OrderTrackingSection orderId={order.id} canEdit={canDispatch} />

      {/* Tooteread + rikastus */}
      <div className="rounded border border-slate-200 bg-white overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-left text-slate-600">
            <tr>
              <th className="px-3 py-2 font-semibold">Toode</th>
              <th className="px-3 py-2 font-semibold">SKU</th>
              <th className="px-3 py-2 font-semibold">Tarnija</th>
              <th className="px-3 py-2 font-semibold text-right">Kogus</th>
              <th className="px-3 py-2 font-semibold text-right">Ühiku hind</th>
              <th className="px-3 py-2 font-semibold text-right">Kulu (neto)</th>
              <th className="px-3 py-2 font-semibold text-right">Marginaal</th>
            </tr>
          </thead>
          <tbody>
            {items.map((it) => {
              const en = enrich[it.variant_id] || {}
              const sku = en.supplier_sku || it.variant_sku || "—"
              const supplier = en.supplier?.name || "—"
              return (
                <tr key={it.id} className="border-t border-slate-100 align-top">
                  <td className="px-3 py-2">
                    <div className="flex items-center gap-2">
                      {it.thumbnail && (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={it.thumbnail} alt="" className="h-8 w-8 rounded object-cover" />
                      )}
                      <span title={origHint(it, enrich)}>{displayTitle(it, enrich, locale)}</span>
                    </div>
                  </td>
                  <td className="px-3 py-2 font-mono text-xs text-slate-600">{sku}</td>
                  <td className="px-3 py-2 text-slate-600">
                    {en.supplier_url ? (
                      <a href={en.supplier_url} target="_blank" rel="noopener noreferrer" className="text-[#0b7d79] hover:underline">
                        {supplier}
                      </a>
                    ) : (
                      supplier
                    )}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">{it.quantity}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{eur(it.unit_price)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {(() => {
                      const m = costMark(en)
                      return m ? (
                        <span className={`mr-1 text-[10px] ${m.cls}`} title={m.title}>
                          {m.sym}{" "}
                        </span>
                      ) : null
                    })()}
                    {eurFromEuros(en.cost_net)}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {pct(en.margin)}
                    {(() => {
                      const m = en.margin != null ? costMark(en) : null
                      return m ? (
                        <span className={`ml-1 text-[10px] ${m.cls}`} title={m.title}>
                          {m.sym}
                        </span>
                      ) : null
                    })()}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      {/* Tarnija arve (Moodul 3) */}
      <SupplierInvoiceSection orderId={order.id} canEdit={canInvoice} />

      {/* Tagastused */}
      <div>
        <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
          <h2 className="font-semibold">Tagastused</h2>
          {canCreateReturn && (
            <button
              onClick={() => setShowCreate((v) => !v)}
              disabled={busy}
              className="rounded border border-[#0b7d79] px-3 py-1.5 text-[#0b7d79] text-sm font-medium hover:bg-[#0b7d79]/5 disabled:opacity-50"
            >
              {showCreate ? "Tühista" : "+ Loo tagastus"}
            </button>
          )}
        </div>

        {canCreateReturn && showCreate && (
          <div className="mb-3 rounded border border-[#0b7d79]/40 bg-[#0b7d79]/5 p-4 text-sm">
            <h3 className="font-semibold mb-2">Uus tagastus — vali tooted ja kogus</h3>
            <div className="space-y-2">
              {items.map((it) => (
                <div key={it.id} className="flex items-center justify-between gap-3">
                  <span className="flex-1" title={origHint(it, enrich)}>
                    {displayTitle(it, enrich, locale)} <span className="text-slate-400">(tellitud {it.quantity})</span>
                  </span>
                  <input
                    type="number"
                    min={0}
                    max={it.quantity}
                    value={createQty[it.id] ?? 0}
                    onChange={(e) =>
                      setCreateQty((s) => ({
                        ...s,
                        [it.id]: Math.max(0, Math.min(Number(it.quantity), Number(e.target.value) || 0)),
                      }))
                    }
                    className="w-20 rounded border border-slate-300 p-1 text-right tabular-nums"
                  />
                </div>
              ))}
            </div>
            <div className="mt-3">
              <label className="block text-slate-600 mb-1">
                Põhjus <span className="text-rose-600">*</span>
              </label>
              <select
                value={createReasonCode}
                onChange={(e) => setCreateReasonCode(e.target.value as ReturnReasonCode | "")}
                className="w-full rounded border border-slate-300 p-2 bg-white"
              >
                <option value="">— vali põhjus —</option>
                {RETURN_REASONS.map((r) => (
                  <option key={r.code} value={r.code}>
                    {r.et}
                  </option>
                ))}
              </select>
              {RETURN_REASONS.find((r) => r.code === createReasonCode)?.requires_detail && (
                <textarea
                  value={createReasonDetail}
                  onChange={(e) => setCreateReasonDetail(e.target.value)}
                  placeholder="Selgitus (kohustuslik, kui 'Muu')…"
                  rows={2}
                  className="mt-2 w-full rounded border border-slate-300 p-2"
                />
              )}
            </div>
            <button
              onClick={doCreateReturn}
              disabled={busy}
              className="mt-3 rounded bg-[#0b7d79] px-3 py-1.5 text-white text-sm font-medium hover:bg-[#09645f] disabled:opacity-50"
            >
              {busy ? "Loon…" : "Loo tagastus"}
            </button>
          </div>
        )}

        {/* Kliendi fotod (PRIVAATNE bucket, ajutine signeeritud link — isikuandmed) */}
        <div className="mb-3">
          {photoCount === 0 ? (
            // Fotosid pole → ära näita "Vaata" nuppu (Tarmo 2026-12-23: nupp eksitas, kui fotosid polnud).
            <p className="text-sm text-slate-400">Kliendi fotosid pole.</p>
          ) : photos === null ? (
            <button
              onClick={loadPhotos}
              disabled={photosBusy}
              className="rounded border border-slate-300 px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              {photosBusy ? "Laen fotosid…" : `🖼 Vaata kliendi fotosid (${photoCount})`}
            </button>
          ) : photos.length === 0 ? (
            <p className="text-sm text-slate-500">{photosMsg || "Fotosid pole."}</p>
          ) : (
            <div className="rounded border border-slate-200 bg-white p-3">
              <p className="mb-2 text-xs text-slate-500">
                Kliendi lisatud fotod · ajutine link (aegub 5 min). Isikuandmed — ära jaga.
              </p>
              <div className="flex flex-wrap gap-2">
                {photos.map((p, i) =>
                  p.url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <a key={i} href={p.url} target="_blank" rel="noopener noreferrer">
                      <img
                        src={p.url}
                        alt={`tagastuse foto ${i + 1}`}
                        className="h-24 w-24 rounded border border-slate-200 object-cover hover:opacity-90"
                      />
                    </a>
                  ) : (
                    <div key={i} className="flex h-24 w-24 items-center justify-center rounded border border-slate-200 text-xs text-slate-400">
                      viga
                    </div>
                  )
                )}
              </div>
            </div>
          )}
          {photosMsg && photos !== null && photos.length > 0 && (
            <p className="mt-1 text-xs text-rose-600">{photosMsg}</p>
          )}
        </div>

        {returnsState.length === 0 ? (
          <div className="rounded border border-slate-200 bg-white p-4 text-sm text-slate-500">
            Tagastusi pole.
          </div>
        ) : (
          <div className="space-y-3">
            {returnsState.map((r) => {
              const rev = reviewState[r.id] || {}
              const reason = reasons?.[r.id]
              const reasonLabel = reason
                ? RETURN_REASONS.find((rr) => rr.code === reason.reason_code)?.et || reason.reason_code
                : null
              const received = !!r.received_at
              const rl = returnLabel(r.status)
              // 🛡 Tühistatud tagastusel EI tohi aktiivseid toiminguid näidata (#49/#10 intsident,
              //    2026-12-21). Juur: canReceive/canReview on rolli-põhised, EI arvestanud olekut →
              //    tühistatud #10 näitas Saabus/Vastab nuppe. Server + DB-trigger on taga, UI peidab.
              const isCanceled = r.status === "canceled"
              // 🚦 JÄRJEKORRA-VÄRAV (Tarmo 2026-12-22, #49/#9): OTSUSED (Vastab/Ei vasta/kauba saatus)
              //    on KEELATUD, kuni kaup on SAABUNUKS märgitud. Juur: #9 sai "Vastab" + kreeditarve,
              //    kuigi "Saabus" oli märkimata. Server-värav + DB-trigger 020 on taga; UI peidab.
              const canDecide = canReview && !isCanceled && received
              return (
                <div key={r.id} className="rounded border border-slate-200 bg-white p-4 text-sm">
                  <div className="flex flex-wrap items-center gap-3 mb-3">
                    <span className="font-semibold">Tagastus #{r.display_id ?? r.id.slice(-6)}</span>
                    <StatusPill {...rl} />
                    {isCanceled && (
                      <span className="rounded bg-rose-50 px-2 py-1 text-xs font-medium text-rose-700">
                        Tühistatud — toimingud pole võimalikud
                      </span>
                    )}
                    {canReceive && !received && !isCanceled && (
                      <button
                        onClick={() => doReceive(r)}
                        disabled={busy}
                        className="ml-auto rounded bg-[#0b7d79] px-3 py-1.5 text-white text-sm font-medium hover:bg-[#09645f] disabled:opacity-50"
                      >
                        {busy ? "…" : "Märgi saabunuks"}
                      </button>
                    )}
                  </div>
                  {/* TAGASTUSE PÕHJUS (kliendi/admin vorm → xl_return_reason). Kohustuslik nähtavus. */}
                  {reasonLabel ? (
                    <div className="mb-3 rounded border border-slate-200 bg-slate-50 px-3 py-2 text-sm">
                      <span className="font-medium text-slate-700">Põhjus:</span>{" "}
                      <span className="text-slate-900">{reasonLabel}</span>
                      {reason?.channel ? (
                        <span className="ml-2 rounded bg-slate-200 px-1.5 py-0.5 text-xs text-slate-600">
                          {reason.channel === "klient" ? "kliendi vorm" : reason.channel}
                        </span>
                      ) : null}
                      {reason?.reason_detail ? (
                        <p className="mt-1 text-slate-600">{reason.reason_detail}</p>
                      ) : null}
                      {reason?.customer_note ? (
                        <p className="mt-1 text-slate-500">
                          <span className="font-medium">Kliendi märkus:</span> {reason.customer_note}
                        </p>
                      ) : null}
                    </div>
                  ) : null}
                  <div className="flex flex-wrap items-center gap-6">
                    {/* SAABUMINE — selge read-only NÄIDIK (mitte klikitav checkbox, Tarmo 2026-12-22).
                        Vastuvõtt toimub "Märgi saabunuks" nupuga (üleval) või Medusa /app-is — EI ole kast. */}
                    {received ? (
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-700">
                        <span aria-hidden>✓</span> Saabunud ({adminDate(r.received_at)})
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-700">
                        <span aria-hidden>○</span> Pole veel saabunud
                      </span>
                    )}
                    {/* seisukord */}
                    <label className={`flex items-center gap-2 ${canReview && !isCanceled ? "cursor-pointer" : "opacity-60"}`}>
                      <input
                        type="checkbox"
                        checked={!!rev.condition_ok}
                        disabled={!canReview || busy || isCanceled}
                        onChange={(e) => saveReview(r.id, { condition_ok: e.target.checked })}
                        className="h-4 w-4"
                      />
                      Seisukord korras
                    </label>
                  </div>
                  {/* JÄRJEKORRA-VIHJE: otsus lukus kuni kaup saabunud (Tarmo 2026-12-22, #49/#9). */}
                  {canReview && !isCanceled && !received && (
                    <p className="mt-2 rounded border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                      Otsused (Vastab / Ei vasta / kauba saatus) on lukus, kuni kaup on saabunuks märgitud.
                      Märgi kaup kõigepealt <strong>saabunuks</strong>, seejärel saad otsustada.
                    </p>
                  )}
                  {/* OTSUS — kaks tahtlikku nuppu (Tarmo loogikaparandus 2026-12-20):
                      Vastab = AKTSEPTEERI → kreeditarve + raha-tagastus (sama tehing, idempotentne).
                      Ei vasta = KEELDU → keeldumiskiri kliendile, EI kreeditarvet/refund'i. */}
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <span className="text-xs font-medium text-slate-500">Otsus:</span>
                    <button
                      type="button"
                      disabled={!canDecide || busy}
                      onClick={() => {
                        if (
                          !confirm(
                            "Kinnitada 'Vastab'? Väljastatakse kreeditarve ja käivitatakse rahatagastus (Montonio). Kordus-klikk ei tee topelt-hüvitist."
                          )
                        )
                          return
                        saveReview(r.id, { matches: true })
                      }}
                      className={`rounded px-3 py-1.5 text-sm font-medium disabled:opacity-50 ${
                        rev.matches === true
                          ? "bg-emerald-600 text-white"
                          : "border border-emerald-600 text-emerald-700 hover:bg-emerald-50"
                      }`}
                    >
                      {rev.matches === true ? "✓ Vastab (kinnitatud)" : "Vastab → kreeditarve + raha"}
                    </button>
                    <button
                      type="button"
                      disabled={!canDecide || busy}
                      onClick={() => {
                        if (
                          !confirm(
                            "Märkida 'Ei vasta' (keeldume tagastusest)? Kliendile saadetakse keeldumiskiri. Kreeditarvet ega raha-tagastust EI tehta."
                          )
                        )
                          return
                        saveReview(r.id, { matches: false })
                      }}
                      className={`rounded px-3 py-1.5 text-sm font-medium disabled:opacity-50 ${
                        rev.matches === false
                          ? "bg-rose-600 text-white"
                          : "border border-rose-500 text-rose-700 hover:bg-rose-50"
                      }`}
                    >
                      {rev.matches === false ? "✗ Ei vasta (keeldutud)" : "Ei vasta → keeldumiskiri"}
                    </button>
                  </div>

                  {/* KAUBA SAATUS (dispositsioon) — kohustuslik valik koos otsusega (part 3, Tarmo 2026-12-20).
                      v1: logi + tööjärjekord (ei muuda laoseisu/ei loo elus-kuulutust vastuvõtu-klõpsul). */}
                  {canReview && !isCanceled && (
                    <div className="mt-3 rounded border border-slate-200 bg-slate-50 p-3">
                      <div className="flex flex-wrap items-end gap-3">
                        <div>
                          <label className="block text-xs font-medium text-slate-500 mb-1">
                            Kauba saatus {rev.disposition ? "" : <span className="text-rose-600">*</span>}
                          </label>
                          <select
                            value={dispCode[r.id] ?? (rev.disposition || "")}
                            disabled={busy || !received}
                            onChange={(e) => {
                              const v = e.target.value as DispositionCode | ""
                              setDispCode((s) => ({ ...s, [r.id]: v }))
                              if (!DISPOSITIONS.find((d) => d.code === v)?.requires_condition) {
                                setDispCondition((s) => ({ ...s, [r.id]: "" }))
                              }
                            }}
                            className="rounded border border-slate-300 p-2 text-sm bg-white"
                          >
                            <option value="">— vali saatus —</option>
                            {DISPOSITIONS.map((d) => (
                              <option key={d.code} value={d.code}>
                                {d.et}
                              </option>
                            ))}
                          </select>
                        </div>
                        {DISPOSITIONS.find((d) => d.code === (dispCode[r.id] ?? rev.disposition))?.requires_condition && (
                          <div>
                            <label className="block text-xs font-medium text-slate-500 mb-1">
                              Seisukord <span className="text-rose-600">*</span>
                            </label>
                            <select
                              value={dispCondition[r.id] ?? (rev.disposition_condition || "")}
                              disabled={busy || !received}
                              onChange={(e) =>
                                setDispCondition((s) => ({ ...s, [r.id]: e.target.value as OutletConditionCode | "" }))
                              }
                              className="rounded border border-slate-300 p-2 text-sm bg-white"
                            >
                              <option value="">— vali seisukord —</option>
                              {OUTLET_CONDITIONS.map((c) => (
                                <option key={c.code} value={c.code}>
                                  {c.et}
                                </option>
                              ))}
                            </select>
                          </div>
                        )}
                        <button
                          type="button"
                          disabled={busy || !received || !(dispCode[r.id] ?? rev.disposition)}
                          onClick={() => saveDisposition(r.id)}
                          className="rounded bg-slate-700 px-3 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
                        >
                          {busy ? "…" : "Salvesta saatus"}
                        </button>
                      </div>
                      {(dispCode[r.id] ?? rev.disposition) && (
                        <p className="mt-2 text-xs text-slate-500">
                          Järgmine samm:{" "}
                          {DISPOSITIONS.find((d) => d.code === (dispCode[r.id] ?? rev.disposition))?.next_et}
                        </p>
                      )}
                      {rev.disposition && (
                        <p className="mt-1 text-xs text-emerald-700">
                          ✓ Salvestatud: {DISPOSITIONS.find((d) => d.code === rev.disposition)?.et}
                          {rev.disposition_condition
                            ? ` (${OUTLET_CONDITIONS.find((c) => c.code === rev.disposition_condition)?.et})`
                            : ""}
                        </p>
                      )}
                    </div>
                  )}

                  {/* Moodul 5: kauba saatus "tarnijale" → tarnija-poolse tagastuse jälgimine. */}
                  {rev.disposition === "tarnijale" && (
                    <SupplierReturnPanel returnId={r.id} orderId={order.id} canEdit={canReview && !isCanceled} />
                  )}

                  {canReview && !isCanceled && (
                    <div className="mt-3">
                      <textarea
                        defaultValue={rev.note || ""}
                        placeholder="Märkus (valikuline)…"
                        rows={2}
                        className="w-full rounded border border-slate-300 p-2 text-sm"
                        onBlur={(e) => {
                          if (e.target.value !== (rev.note || "")) saveReview(r.id, { note: e.target.value })
                        }}
                      />
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}

// ── Moodul 5: Tarnijale tagasi (tarnija-poolne tagastus) ────────────────────
// Kuvatakse kui tagastuse kauba-saatus = "tarnijale". Juhendab, kus tarnija kontos
// tagastus/garantii esitada (link suppliers.yaml return_url_template'ist, tarnija-agnostiline),
// ja hoiab tarnija tagastuse nr + staatust + kuupäevi. >30 p lahendamata → öine Telegram.
type SupplierReturnRow = {
  return_id: string
  supplier_slug: string
  supplier_return_no: string | null
  status: string
  submitted_at: string | null
  resolved_at: string | null
  note: string | null
  updated_by: string | null
  updated_at: string | null
}

function toDateInput(v: string | null | undefined): string {
  if (!v) return ""
  const d = new Date(v)
  return isNaN(d.getTime()) ? "" : d.toISOString().slice(0, 10)
}

function SupplierReturnPanel({
  returnId,
  orderId,
  canEdit,
}: {
  returnId: string
  orderId: string
  canEdit: boolean
}) {
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ tone: "ok" | "err"; text: string } | null>(null)
  const [returnUrls, setReturnUrls] = useState<Record<string, string | null>>({})
  const [row, setRow] = useState<SupplierReturnRow | null>(null)
  // Vorm
  const [supplierSlug, setSupplierSlug] = useState("")
  const [returnNo, setReturnNo] = useState("")
  const [status, setStatus] = useState("esitatud")
  const [submittedAt, setSubmittedAt] = useState("")
  const [resolvedAt, setResolvedAt] = useState("")
  const [note, setNote] = useState("")

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch(`/api/admin/supplier-return?return_ids=${encodeURIComponent(returnId)}`)
      const j = await res.json()
      if (!res.ok || !j.ok) throw new Error(j.error || `HTTP ${res.status}`)
      const urls: Record<string, string | null> = j.return_urls || {}
      setReturnUrls(urls)
      const r: SupplierReturnRow | undefined = j.rows?.[returnId]
      const slugs = Object.keys(urls)
      if (r) {
        setRow(r)
        setSupplierSlug(r.supplier_slug)
        setReturnNo(r.supplier_return_no || "")
        setStatus(r.status || "esitatud")
        setSubmittedAt(toDateInput(r.submitted_at))
        setResolvedAt(toDateInput(r.resolved_at))
        setNote(r.note || "")
      } else {
        // Vaikimisi: ainus aktiivne tarnija, kui neid on täpselt üks.
        setSupplierSlug(slugs.length === 1 ? slugs[0] : "")
      }
    } catch (e) {
      setMsg({ tone: "err", text: e instanceof Error ? e.message : "Laadimine ebaõnnestus" })
    } finally {
      setLoading(false)
    }
  }, [returnId])

  useEffect(() => {
    load()
  }, [load])

  async function save() {
    if (busy) return
    if (!supplierSlug) {
      setMsg({ tone: "err", text: "Vali tarnija." })
      return
    }
    setBusy(true)
    setMsg(null)
    try {
      const res = await fetch("/api/admin/supplier-return", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          return_id: returnId,
          order_id: orderId,
          supplier_slug: supplierSlug,
          supplier_return_no: returnNo.trim() || undefined,
          status,
          submitted_at: submittedAt || undefined,
          resolved_at: resolvedAt || undefined,
          note: note.trim() || undefined,
        }),
      })
      const j = await res.json()
      if (!res.ok || !j.ok) throw new Error(j.error || `HTTP ${res.status}`)
      setMsg({ tone: "ok", text: "Tarnija-tagastus salvestatud." })
      await load()
    } catch (e) {
      setMsg({ tone: "err", text: e instanceof Error ? e.message : "Salvestus ebaõnnestus" })
    } finally {
      setBusy(false)
    }
  }

  const returnUrl = supplierSlug ? returnUrls[supplierSlug] : null

  return (
    <div className="mt-3 rounded border border-sky-200 bg-sky-50 p-3" data-testid="supplier-return-panel">
      <div className="mb-2 flex items-center gap-2">
        <span aria-hidden>↩️</span>
        <h4 className="font-semibold text-slate-800">Tarnijale tagasi</h4>
      </div>

      {msg && (
        <div className={`mb-2 rounded px-3 py-2 text-xs ${msg.tone === "ok" ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-700"}`}>
          {msg.text}
        </div>
      )}

      {loading ? (
        <div className="text-slate-500 text-sm">Laadin…</div>
      ) : (
        <>
          {/* JUHIS: kus tarnija kontos tagastus esitada. */}
          <div className="mb-3 rounded bg-white border border-sky-100 px-3 py-2 text-xs text-slate-600">
            Esita tagastus/garantii <strong>tarnija kontos</strong> (nt tellimuse all). Seejärel sisesta siia
            tarnija tagastuse number ja staatus, et saaksime järge pidada.
            {returnUrl ? (
              <>
                {" "}
                <a href={returnUrl} target="_blank" rel="noopener noreferrer" className="text-[#0b7d79] font-medium hover:underline">
                  Ava tarnija konto →
                </a>
              </>
            ) : supplierSlug ? (
              <span className="ml-1 text-slate-400">(konto-link puudub — vt tarnija konto käsitsi)</span>
            ) : null}
          </div>

          {canEdit ? (
            <div className="flex flex-wrap items-end gap-3">
              <label className="flex flex-col text-xs text-slate-600">
                Tarnija
                <select
                  value={supplierSlug}
                  onChange={(e) => setSupplierSlug(e.target.value)}
                  disabled={busy}
                  data-testid="supplier-return-slug"
                  className="mt-1 rounded border border-slate-300 bg-white px-2 py-1.5 text-sm"
                >
                  <option value="">— vali tarnija —</option>
                  {Object.keys(returnUrls).map((slug) => (
                    <option key={slug} value={slug}>
                      {slug}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col text-xs text-slate-600">
                Tarnija tagastuse nr
                <input
                  value={returnNo}
                  onChange={(e) => setReturnNo(e.target.value)}
                  disabled={busy}
                  data-testid="supplier-return-no"
                  className="mt-1 w-40 rounded border border-slate-300 px-2 py-1 text-sm"
                />
              </label>
              <label className="flex flex-col text-xs text-slate-600">
                Staatus
                <select
                  value={status}
                  onChange={(e) => setStatus(e.target.value)}
                  disabled={busy}
                  data-testid="supplier-return-status"
                  className="mt-1 rounded border border-slate-300 bg-white px-2 py-1.5 text-sm"
                >
                  {SUPPLIER_RETURN_STATUSES.map((s) => (
                    <option key={s.code} value={s.code}>
                      {s.et}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col text-xs text-slate-600">
                Esitatud
                <input
                  type="date"
                  value={submittedAt}
                  onChange={(e) => setSubmittedAt(e.target.value)}
                  disabled={busy}
                  className="mt-1 rounded border border-slate-300 px-2 py-1 text-sm"
                />
              </label>
              <label className="flex flex-col text-xs text-slate-600">
                Lahendatud
                <input
                  type="date"
                  value={resolvedAt}
                  onChange={(e) => setResolvedAt(e.target.value)}
                  disabled={busy}
                  className="mt-1 rounded border border-slate-300 px-2 py-1 text-sm"
                />
              </label>
              <button
                onClick={save}
                disabled={busy}
                data-testid="supplier-return-save"
                className="rounded bg-[#0b7d79] px-3 py-1.5 text-white text-sm font-medium hover:bg-[#09645f] disabled:opacity-50"
              >
                {busy ? "Salvestan…" : row ? "Uuenda" : "Salvesta"}
              </button>
            </div>
          ) : (
            <div className="text-xs text-slate-600">
              {row
                ? `${row.supplier_slug} · ${SUPPLIER_RETURN_STATUSES.find((s) => s.code === row.status)?.et || row.status}` +
                  (row.supplier_return_no ? ` · nr ${row.supplier_return_no}` : "")
                : "Tarnija-tagastust pole veel sisestatud."}
            </div>
          )}

          {row?.updated_at && (
            <p className="mt-2 text-xs text-slate-400">
              Viimati: {adminDateTimeFull(row.updated_at)}
              {row.updated_by ? ` · ${row.updated_by}` : ""}
            </p>
          )}
        </>
      )}
    </div>
  )
}

// ── Moodul 2: Jälgimiskoodid / pakid ────────────────────────────────────────
// Üks tellimus → mitu paki-rida. Iga lisatud kood saadab KOHE kliendile eraldi
// kirja (backend). Erand 1: 1 toode × kogus 1 + esimene kood → backend tagastab
// auto_dispatch=true → kutsume KOHE /api/admin/orders/dispatch (esimene kood = väljastatud).
type TrackingRow = {
  id: string
  package_no: number
  tracking_code: string
  carrier?: string | null
  tracking_url?: string | null
  email_sent_at?: string | null
  created_at?: string
}

type CourierOpt = { slug: string; name: string; url_template?: string | null }

function OrderTrackingSection({ orderId, canEdit }: { orderId: string; canEdit: boolean }) {
  const [rows, setRows] = useState<TrackingRow[]>([])
  const [couriers, setCouriers] = useState<CourierOpt[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ tone: "ok" | "err"; text: string } | null>(null)
  const [code, setCode] = useState("")
  const [carrier, setCarrier] = useState("")
  const [url, setUrl] = useState("")

  // Kuller ilma jälgimis-malli ("muu" vms) → link kohustuslik.
  const selectedCourier = couriers.find((c) => c.slug === carrier)
  const needsManualUrl = !!selectedCourier && !selectedCourier.url_template

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch(`/api/admin/order-tracking?order_id=${encodeURIComponent(orderId)}`)
      const j = await res.json()
      if (!res.ok || !j.ok) throw new Error(j.error || `HTTP ${res.status}`)
      setRows(j.rows || [])
      if (Array.isArray(j.couriers)) setCouriers(j.couriers)
    } catch (e) {
      setMsg({ tone: "err", text: e instanceof Error ? e.message : "Laadimine ebaõnnestus" })
    } finally {
      setLoading(false)
    }
  }, [orderId])

  useEffect(() => {
    load()
  }, [load])

  async function addTracking() {
    if (busy) return
    const c = code.trim()
    if (!c) {
      setMsg({ tone: "err", text: "Sisesta jälgimiskood." })
      return
    }
    if (needsManualUrl && !url.trim()) {
      setMsg({ tone: "err", text: "Selle kulleri puhul on jälgimis-link kohustuslik." })
      return
    }
    setBusy(true)
    setMsg(null)
    try {
      const res = await fetch("/api/admin/order-tracking", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          order_id: orderId,
          tracking_code: c,
          carrier: carrier.trim() || undefined,
          tracking_url: url.trim() || undefined,
        }),
      })
      const j = await res.json()
      if (!res.ok || !j.ok) throw new Error(j.error || `HTTP ${res.status}`)
      setCode("")
      setCarrier("")
      setUrl("")
      let note = j.email_sent ? "Pakk lisatud — kiri kliendile saadetud." : "Pakk lisatud (kiri EI läinud — vaata Telegramist)."
      // Erand 1: 1 toode × kogus 1 → esimene kood = automaatselt väljastatud.
      if (j.auto_dispatch) {
        try {
          const dr = await fetch("/api/admin/orders/dispatch", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ order_id: orderId }),
          })
          const dj = await dr.json()
          if (dr.ok && dj.ok) note += " Tellimus automaatselt väljastatud (1 toode) — laadi leht uuesti."
        } catch {
          /* auto-väljastus kukkus — pakk+kiri siiski tehtud, admin saab käsitsi väljastada */
        }
      }
      setMsg({ tone: "ok", text: note })
      await load()
    } catch (e) {
      setMsg({ tone: "err", text: e instanceof Error ? e.message : "Lisamine ebaõnnestus" })
    } finally {
      setBusy(false)
    }
  }

  async function deleteTracking(id: string) {
    if (busy) return
    if (!confirm("Eemalda see jälgimiskood? (Juba saadetud kirja see ei tühista.)")) return
    setBusy(true)
    setMsg(null)
    try {
      const res = await fetch("/api/admin/order-tracking", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, order_id: orderId }),
      })
      const j = await res.json()
      if (!res.ok || !j.ok) throw new Error(j.error || `HTTP ${res.status}`)
      setMsg({ tone: "ok", text: "Jälgimiskood eemaldatud." })
      await load()
    } catch (e) {
      setMsg({ tone: "err", text: e instanceof Error ? e.message : "Kustutamine ebaõnnestus" })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="rounded border border-slate-200 bg-white p-4 text-sm" data-testid="order-tracking">
      <h2 className="font-semibold mb-2">Jälgimiskoodid / pakid</h2>
      <p className="text-slate-500 mb-3 text-xs">
        Iga lisatud kood saadab kliendile kohe eraldi paki-kirja. Üks tellimus võib saabuda mitme pakina.
      </p>

      {msg && (
        <div className={`mb-3 rounded px-3 py-2 text-xs ${msg.tone === "ok" ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-700"}`}>
          {msg.text}
        </div>
      )}

      {loading ? (
        <div className="text-slate-500">Laadin…</div>
      ) : rows.length ? (
        <ul className="mb-4 space-y-2" data-testid="tracking-list">
          {rows.map((r) => (
            <li key={r.id} className="flex items-center justify-between gap-3 rounded border border-slate-100 bg-slate-50 px-3 py-2">
              <div className="min-w-0">
                <span className="font-medium">Pakk {r.package_no}</span>
                {r.carrier ? <span className="text-slate-500"> · {r.carrier}</span> : null}
                <span className="text-slate-700"> · </span>
                {r.tracking_url ? (
                  <a href={r.tracking_url} target="_blank" rel="noopener noreferrer" className="text-[#0b7d79] underline break-all">
                    {r.tracking_code}
                  </a>
                ) : (
                  <span className="break-all">{r.tracking_code}</span>
                )}
                <span className="ml-2 text-xs text-slate-400">
                  {r.email_sent_at ? "✉ kiri saadetud" : "✉ kiri ootel"}
                </span>
              </div>
              {canEdit && (
                <button
                  onClick={() => deleteTracking(r.id)}
                  disabled={busy}
                  className="shrink-0 text-xs text-red-600 hover:underline disabled:opacity-50"
                >
                  Eemalda
                </button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <div className="mb-4 text-slate-500" data-testid="tracking-empty">
          Jälgimiskoode pole veel lisatud.
        </div>
      )}

      {canEdit && (
        <div className="flex flex-wrap items-end gap-2 border-t border-slate-100 pt-3">
          <label className="flex flex-col text-xs text-slate-600">
            Jälgimiskood
            <input
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="nt 1Z999..."
              data-testid="tracking-code"
              className="mt-1 w-48 rounded border border-slate-300 px-2 py-1 text-sm"
            />
          </label>
          <label className="flex flex-col text-xs text-slate-600">
            Kuller
            <select
              value={carrier}
              onChange={(e) => setCarrier(e.target.value)}
              data-testid="tracking-carrier"
              className="mt-1 w-36 rounded border border-slate-300 px-2 py-1 text-sm"
            >
              <option value="">— vali —</option>
              {couriers.map((c) => (
                <option key={c.slug} value={c.slug}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col text-xs text-slate-600">
            {needsManualUrl ? "Jälgimis-link (kohustuslik)" : "Jälgimis-link (valikuline)"}
            <input
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://..."
              data-testid="tracking-url"
              className={`mt-1 w-56 rounded border px-2 py-1 text-sm ${
                needsManualUrl && !url.trim() ? "border-red-400" : "border-slate-300"
              }`}
            />
          </label>
          <button
            onClick={addTracking}
            disabled={busy || (needsManualUrl && !url.trim())}
            data-testid="tracking-add"
            className="rounded bg-[#0b7d79] px-3 py-1.5 text-white text-sm font-medium hover:bg-[#09645f] disabled:opacity-50"
          >
            {busy ? "Lisan…" : "Lisa pakk + saada kiri"}
          </button>
        </div>
      )}
    </div>
  )
}

// ── Moodul 3: Tarnija arve ──────────────────────────────────────────────
type InvoiceSupplier = {
  supplier_slug: string
  name: string
  vat_id: string | null
  reverse_charge: boolean
  line_count: number
  invoiced_line_count: number
  invoice_no: string | null
  invoice_net_cents: number | null
  invoice_shipping_cents: number | null
  invoice_received_at: string | null
  invoice_by: string | null
}

function centsToInput(c: number | null | undefined): string {
  if (c == null) return ""
  return (c / 100).toFixed(2)
}
function inputToCents(s: string): number | null {
  const v = s.trim().replace(",", ".")
  if (v === "") return null
  const n = Number(v)
  if (!Number.isFinite(n) || n < 0) return NaN
  return Math.round(n * 100)
}

function SupplierInvoiceSection({ orderId, canEdit }: { orderId: string; canEdit: boolean }) {
  const [suppliers, setSuppliers] = useState<InvoiceSupplier[]>([])
  const [buyerVatId, setBuyerVatId] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState<string | null>(null)
  const [msg, setMsg] = useState<{ tone: "ok" | "err"; text: string } | null>(null)
  // Vormi-sisend per tarnija (slug → {no, net, ship})
  const [form, setForm] = useState<Record<string, { no: string; net: string; ship: string }>>({})

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch(`/api/admin/supplier-invoice?order_id=${encodeURIComponent(orderId)}`)
      const j = await res.json()
      if (!res.ok || !j.ok) throw new Error(j.error || `HTTP ${res.status}`)
      const list: InvoiceSupplier[] = j.suppliers || []
      setSuppliers(list)
      setBuyerVatId(j.buyer_vat_id ?? null)
      // Täida vorm salvestatud väärtustega (muutmiseks)
      const f: Record<string, { no: string; net: string; ship: string }> = {}
      for (const s of list) {
        f[s.supplier_slug] = {
          no: s.invoice_no || "",
          net: centsToInput(s.invoice_net_cents),
          ship: centsToInput(s.invoice_shipping_cents),
        }
      }
      setForm(f)
    } catch (e) {
      setMsg({ tone: "err", text: e instanceof Error ? e.message : "Laadimine ebaõnnestus" })
    } finally {
      setLoading(false)
    }
  }, [orderId])

  useEffect(() => {
    load()
  }, [load])

  function setField(slug: string, key: "no" | "net" | "ship", val: string) {
    setForm((prev) => ({ ...prev, [slug]: { ...(prev[slug] || { no: "", net: "", ship: "" }), [key]: val } }))
  }

  async function save(slug: string) {
    if (busy) return
    const f = form[slug] || { no: "", net: "", ship: "" }
    const netCents = inputToCents(f.net)
    if (netCents == null) {
      setMsg({ tone: "err", text: "Sisesta toodete neto-summa (KM-ta)." })
      return
    }
    if (Number.isNaN(netCents)) {
      setMsg({ tone: "err", text: "Toodete neto peab olema number ≥ 0." })
      return
    }
    const shipRaw = inputToCents(f.ship)
    if (Number.isNaN(shipRaw)) {
      setMsg({ tone: "err", text: "Tarne peab olema number ≥ 0." })
      return
    }
    const shipCents = shipRaw == null ? 0 : shipRaw
    setBusy(slug)
    setMsg(null)
    try {
      const res = await fetch("/api/admin/supplier-invoice", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          order_id: orderId,
          supplier_slug: slug,
          invoice_net_cents: netCents,
          invoice_shipping_cents: shipCents,
          invoice_no: f.no.trim() || undefined,
        }),
      })
      const j = await res.json()
      if (!res.ok || !j.ok) throw new Error(j.error || `HTTP ${res.status}`)
      const n = j.apportion?.lines_updated ?? 0
      setMsg({ tone: "ok", text: `Arve salvestatud — ${n} rida märgitud "✓ arvelt". Laadi leht uuesti, et kulud aruandes värskeneda.` })
      await load()
    } catch (e) {
      setMsg({ tone: "err", text: e instanceof Error ? e.message : "Salvestus ebaõnnestus" })
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="rounded border border-slate-200 bg-white p-4 text-sm" data-testid="supplier-invoice">
      <h2 className="font-semibold mb-2">Tarnija arve</h2>
      <p className="text-slate-500 mb-3 text-xs">
        Sisesta tarnija arvelt <strong>toodete neto</strong> (KM-ta) ja <strong>tarne</strong> eraldi. Toodete neto jaotatakse
        tellimuse ridadele → tegelik ostuhind (<span className="text-emerald-600">✓ arvelt</span>) aruandes. Tarne jääb eraldi
        (ei lisandu toote kulusse).
      </p>

      {msg && (
        <div className={`mb-3 rounded px-3 py-2 text-xs ${msg.tone === "ok" ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-700"}`}>
          {msg.text}
        </div>
      )}

      {loading ? (
        <div className="text-slate-500">Laadin…</div>
      ) : suppliers.length === 0 ? (
        <div className="text-slate-500" data-testid="invoice-empty">
          Tellimusel pole kuluridadega tarnijaid. (Kulu-snapshot tekib tellimuse loomisel.)
        </div>
      ) : (
        <div className="space-y-4">
          {suppliers.map((s) => {
            const f = form[s.supplier_slug] || { no: "", net: "", ship: "" }
            const hasInvoice = s.invoice_net_cents != null
            return (
              <div key={s.supplier_slug} className="rounded border border-slate-100 bg-slate-50 p-3" data-testid={`invoice-supplier-${s.supplier_slug}`}>
                <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                  <div className="font-medium">
                    {s.name}
                    <span className="ml-2 text-xs text-slate-500">
                      {s.invoiced_line_count}/{s.line_count} rida{" "}
                      <span className="text-emerald-600">✓ arvelt</span>
                    </span>
                  </div>
                  {hasInvoice && (
                    <span className="text-xs text-emerald-700" data-testid="invoice-saved">
                      Arve salvestatud{s.invoice_no ? ` (${s.invoice_no})` : ""}
                      {s.invoice_received_at ? ` · ${adminDate(s.invoice_received_at)}` : ""}
                    </span>
                  )}
                </div>

                {s.reverse_charge && (
                  <div className="mb-2 rounded bg-amber-50 px-2 py-1 text-xs text-amber-800" data-testid="invoice-reverse-charge">
                    Pöördmaksustamine 0% (ühendusesisene soetamine) — ostja KMKR {buyerVatId || "—"}.
                    {" "}Tarnija KMKR: {s.vat_id || "—"}. Sisesta arve netosumma (KM-ta).
                  </div>
                )}

                {canEdit ? (
                  <div className="flex flex-wrap items-end gap-2">
                    <label className="flex flex-col text-xs text-slate-600">
                      Arve nr (valikuline)
                      <input
                        value={f.no}
                        onChange={(e) => setField(s.supplier_slug, "no", e.target.value)}
                        data-testid={`invoice-no-${s.supplier_slug}`}
                        className="mt-1 w-40 rounded border border-slate-300 px-2 py-1 text-sm"
                      />
                    </label>
                    <label className="flex flex-col text-xs text-slate-600">
                      Tooted neto € (KM-ta)
                      <input
                        value={f.net}
                        onChange={(e) => setField(s.supplier_slug, "net", e.target.value)}
                        inputMode="decimal"
                        placeholder="0.00"
                        data-testid={`invoice-net-${s.supplier_slug}`}
                        className="mt-1 w-32 rounded border border-slate-300 px-2 py-1 text-sm text-right tabular-nums"
                      />
                    </label>
                    <label className="flex flex-col text-xs text-slate-600">
                      Tarne € (KM-ta)
                      <input
                        value={f.ship}
                        onChange={(e) => setField(s.supplier_slug, "ship", e.target.value)}
                        inputMode="decimal"
                        placeholder="0.00"
                        data-testid={`invoice-ship-${s.supplier_slug}`}
                        className="mt-1 w-28 rounded border border-slate-300 px-2 py-1 text-sm text-right tabular-nums"
                      />
                    </label>
                    <button
                      onClick={() => save(s.supplier_slug)}
                      disabled={busy === s.supplier_slug}
                      data-testid={`invoice-save-${s.supplier_slug}`}
                      className="rounded bg-[#0b7d79] px-3 py-1.5 text-white text-sm font-medium hover:bg-[#09645f] disabled:opacity-50"
                    >
                      {busy === s.supplier_slug ? "Salvestan…" : hasInvoice ? "Uuenda arvet" : "Salvesta arve"}
                    </button>
                  </div>
                ) : (
                  <div className="text-xs text-slate-500">
                    {hasInvoice
                      ? `Tooted ${centsToInput(s.invoice_net_cents)} € · tarne ${centsToInput(s.invoice_shipping_cents) || "0.00"} €`
                      : "Arvet pole veel sisestatud."}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
