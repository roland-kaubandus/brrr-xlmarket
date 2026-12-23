"use client"

/**
 * Kliendi tagastusvorm (TASK 2, viil 5).
 *
 * Ligipääs KAKS teed (vt /api/tagastus route):
 *   1. KIRJA-LINK: /{locale}/tagastus/{orderId}?t=<token>  (ei nõua login'it)
 *   2. KONTO: sisse-logitud klient (localStorage JWT → Authorization: Bearer)
 *
 * HARD #14: kõik UI-stringid tulevad sõnastikust (getTranslations + t), MITTE locale-ternaarid.
 *   Vormingu/koodid (põhjuse-sildid) tulevad return-taxonomy SSoT-st (et/en väljad).
 */

import { useEffect, useMemo, useState } from "react"
import { useParams, usePathname, useSearchParams } from "next/navigation"
import Link from "@/components/SafeLink"
import { getToken } from "@/lib/auth"
import { getTranslations, t as tr, isValidLocale, type Locale, defaultLocale } from "@/lib/i18n"
import { RETURN_REASONS, reasonRequiresDetail } from "@/lib/return-taxonomy"

const MAX_PHOTOS = 6

type OrderItem = {
  id: string
  title: string
  quantity: number
  returnable: number
  already_returned: number
  fully_returned: boolean
  thumbnail: string | null
}
type OrderSummary = {
  id: string
  display_id: number | null
  email: string | null
  currency_code: string
  items: OrderItem[]
  nothing_returnable: boolean
}

type Selected = Record<string, number> // itemId → kogus

export default function ReturnFormPage() {
  const params = useParams()
  const pathname = usePathname()
  const searchParams = useSearchParams()

  const rawLocale = pathname.split("/")[1] || defaultLocale
  const locale: Locale = isValidLocale(rawLocale) ? rawLocale : defaultLocale
  const dict = useMemo(() => getTranslations(locale), [locale])
  const t = (k: string) => tr(dict, `returns.${k}`)

  const orderId = String(params?.orderId || "")
  const token = searchParams.get("t")

  const [loading, setLoading] = useState(true)
  const [order, setOrder] = useState<OrderSummary | null>(null)
  const [photosEnabled, setPhotosEnabled] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)

  // Vormi olek
  const [selected, setSelected] = useState<Selected>({})
  const [reasonCode, setReasonCode] = useState("")
  const [reasonDetail, setReasonDetail] = useState("")
  const [note, setNote] = useState("")
  const [consent, setConsent] = useState(false)
  const [photos, setPhotos] = useState<File[]>([])
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [success, setSuccess] = useState<{ photoErrors?: string[] } | null>(null)

  // Auth-päised: kirja-token on URL-is, muidu konto Bearer.
  function authHeaders(): HeadersInit {
    const h: Record<string, string> = {}
    if (!token) {
      const jwt = getToken()
      if (jwt) h["Authorization"] = `Bearer ${jwt}`
    }
    return h
  }

  useEffect(() => {
    let cancelled = false
    const qs = new URLSearchParams({ orderId })
    if (token) qs.set("t", token)
    fetch(`/api/tagastus?${qs.toString()}`, { headers: authHeaders() })
      .then(async (res) => {
        const data = await res.json().catch(() => ({}))
        if (cancelled) return
        if (!res.ok || !data?.ok) {
          setLoadError(res.status === 403 ? t("accessDenied") : t("notFound"))
          return
        }
        setOrder(data.order)
        setPhotosEnabled(!!data.photos_enabled)
      })
      .catch(() => {
        if (!cancelled) setLoadError(t("notFound"))
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderId, token])

  const requiresDetail = reasonRequiresDetail(reasonCode)
  const anySelected = Object.values(selected).some((q) => q > 0)

  function toggleItem(item: OrderItem, checked: boolean) {
    if (item.fully_returned) return // juba tagastatud → ei saa valida
    setSelected((prev) => {
      const next = { ...prev }
      if (checked) next[item.id] = Math.min(item.returnable, prev[item.id] || 1)
      else delete next[item.id]
      return next
    })
  }
  function setQty(item: OrderItem, qty: number) {
    setSelected((prev) => ({ ...prev, [item.id]: Math.max(1, Math.min(item.returnable, qty)) }))
  }

  function onPhotos(files: FileList | null) {
    if (!files) return
    const imgs = Array.from(files).filter((f) => f.type.startsWith("image/"))
    setPhotos((prev) => [...prev, ...imgs].slice(0, MAX_PHOTOS))
  }
  function removePhoto(i: number) {
    setPhotos((prev) => prev.filter((_, idx) => idx !== i))
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setSubmitError(null)
    if (!anySelected) return setSubmitError(t("noItemsSelected"))
    if (!reasonCode) return setSubmitError(t("reasonRequired"))
    if (requiresDetail && !reasonDetail.trim()) return setSubmitError(t("detailRequired"))

    setSubmitting(true)
    try {
      const fd = new FormData()
      fd.set("orderId", orderId)
      if (token) fd.set("t", token)
      fd.set(
        "items",
        JSON.stringify(
          Object.entries(selected)
            .filter(([, q]) => q > 0)
            .map(([id, quantity]) => ({ id, quantity }))
        )
      )
      fd.set("reason_code", reasonCode)
      if (reasonDetail.trim()) fd.set("reason_detail", reasonDetail.trim())
      if (note.trim()) fd.set("customer_note", note.trim())
      fd.set("consent_withdrawal", consent ? "1" : "0")
      for (const p of photos) fd.append("photos", p)

      const res = await fetch("/api/tagastus", { method: "POST", headers: authHeaders(), body: fd })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data?.ok) {
        setSubmitError(data?.error || t("errorGeneric"))
        return
      }
      setSuccess({ photoErrors: data.photo_errors })
    } catch {
      setSubmitError(t("errorGeneric"))
    } finally {
      setSubmitting(false)
    }
  }

  if (loading) {
    return (
      <div className="min-h-[50vh] flex items-center justify-center">
        <p className="text-sm text-[#64748B]">{t("loading")}</p>
      </div>
    )
  }

  if (loadError) {
    return (
      <div className="max-w-[640px] mx-auto px-4 py-16 text-center">
        <p className="text-sm text-[#DC2626]">{loadError}</p>
        <Link href={`/${locale}/account`} className="inline-block mt-4 text-sm text-[#0b7d79] font-medium hover:underline">
          {t("backToAccount")}
        </Link>
      </div>
    )
  }

  if (success) {
    return (
      <div className="max-w-[640px] mx-auto px-4 py-16 text-center">
        <div className="inline-flex h-12 w-12 items-center justify-center rounded-full bg-[#DCFCE7] text-[#16A34A] text-2xl mb-4">✓</div>
        <h1 className="text-[24px] font-bold text-[#1a1a2e] mb-2">{t("successTitle")}</h1>
        <p className="text-sm text-[#64748B]">{t("successText")}</p>
        {success.photoErrors && success.photoErrors.length > 0 && (
          <div className="mt-4 text-left text-xs text-[#B45309] bg-[#FEF3C7] rounded-lg p-3">
            <p className="font-medium mb-1">{t("photoErrorsTitle")}</p>
            <ul className="list-disc pl-4">
              {success.photoErrors.map((pe, i) => (
                <li key={i}>{pe}</li>
              ))}
            </ul>
          </div>
        )}
        <Link href={`/${locale}/account`} className="inline-block mt-6 text-sm text-[#0b7d79] font-medium hover:underline">
          {t("backToAccount")}
        </Link>
      </div>
    )
  }

  return (
    <div className="max-w-[640px] mx-auto px-4 py-10">
      <h1 className="text-[28px] font-bold text-[#1a1a2e]">{t("title")}</h1>
      <p className="text-sm text-[#64748B] mt-1 mb-6">{t("subtitle")}</p>
      {order && (
        <p className="text-sm text-[#94A3B8] mb-6">
          {t("orderLabel")} {order.display_id ?? order.id}
        </p>
      )}

      <form onSubmit={handleSubmit} className="space-y-6">
        {/* Tooted */}
        <fieldset className="border border-[#E2E8F0] rounded-xl p-5">
          <legend className="px-2 text-sm font-semibold text-[#1a1a2e]">{t("selectItems")}</legend>
          {order?.nothing_returnable && (
            <p className="mt-2 text-sm text-[#B45309] bg-[#FEF3C7] rounded-lg px-3 py-2">
              {t("allReturned")}
            </p>
          )}
          <div className="space-y-3 mt-2">
            {order?.items.map((item) => {
              const checked = item.id in selected
              const done = item.fully_returned
              return (
                <div
                  key={item.id}
                  className={`flex items-center gap-3 ${done ? "opacity-50" : ""}`}
                >
                  <input
                    type="checkbox"
                    id={`it-${item.id}`}
                    checked={checked}
                    disabled={done}
                    onChange={(e) => toggleItem(item, e.target.checked)}
                    className="h-4 w-4 accent-[#0b7d79] disabled:cursor-not-allowed"
                  />
                  {item.thumbnail && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={item.thumbnail} alt="" className="h-10 w-10 rounded object-cover bg-[#F1F5F9]" />
                  )}
                  <label htmlFor={`it-${item.id}`} className="flex-1 text-sm text-[#1a1a2e]">
                    {item.title}
                    {done && (
                      <span className="ml-2 inline-block rounded bg-[#E2E8F0] px-1.5 py-0.5 text-[11px] font-medium text-[#64748B] align-middle">
                        {t("alreadyReturned")}
                      </span>
                    )}
                  </label>
                  {checked && !done && (
                    <div className="flex items-center gap-1">
                      <span className="text-xs text-[#94A3B8]">{t("quantity")}</span>
                      <input
                        type="number"
                        min={1}
                        max={item.returnable}
                        value={selected[item.id]}
                        onChange={(e) => setQty(item, Number(e.target.value))}
                        className="w-16 rounded border border-[#E2E8F0] px-2 py-1 text-sm"
                      />
                      <span className="text-xs text-[#94A3B8]">/ {item.returnable}</span>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        </fieldset>

        {/* Põhjus */}
        <div>
          <label htmlFor="reason" className="block text-sm font-semibold text-[#1a1a2e] mb-1">
            {t("reasonLabel")}
          </label>
          <select
            id="reason"
            value={reasonCode}
            onChange={(e) => setReasonCode(e.target.value)}
            className="w-full rounded-lg border border-[#E2E8F0] px-3 py-2 text-sm bg-white"
          >
            <option value="">{t("reasonPlaceholder")}</option>
            {RETURN_REASONS.map((r) => (
              <option key={r.code} value={r.code}>
                {r[locale]}
              </option>
            ))}
          </select>
          {requiresDetail && (
            <textarea
              value={reasonDetail}
              onChange={(e) => setReasonDetail(e.target.value)}
              placeholder={t("detailPlaceholder")}
              rows={3}
              maxLength={2000}
              className="mt-2 w-full rounded-lg border border-[#E2E8F0] px-3 py-2 text-sm"
            />
          )}
        </div>

        {/* Fotod */}
        <div>
          <label className="block text-sm font-semibold text-[#1a1a2e] mb-1">{t("photosLabel")}</label>
          {photosEnabled ? (
            <>
              <input
                type="file"
                accept="image/*"
                multiple
                onChange={(e) => onPhotos(e.target.files)}
                disabled={photos.length >= MAX_PHOTOS}
                className="block w-full text-sm text-[#64748B] file:mr-3 file:rounded-lg file:border-0 file:bg-[#F1F5F9] file:px-3 file:py-2 file:text-sm"
              />
              <p className="mt-1 text-xs text-[#94A3B8]">{t("photosHint")}</p>
              {photos.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-2">
                  {photos.map((p, i) => (
                    <div key={i} className="flex items-center gap-1 rounded bg-[#F1F5F9] px-2 py-1 text-xs text-[#1a1a2e]">
                      <span className="max-w-[140px] truncate">{p.name}</span>
                      <button type="button" onClick={() => removePhoto(i)} className="text-[#DC2626]" aria-label="remove">
                        ×
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </>
          ) : (
            <p className="text-xs text-[#94A3B8]">{t("photosDisabled")}</p>
          )}
        </div>

        {/* Lisainfo */}
        <div>
          <label htmlFor="note" className="block text-sm font-semibold text-[#1a1a2e] mb-1">
            {t("noteLabel")}
          </label>
          <textarea
            id="note"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder={t("notePlaceholder")}
            rows={3}
            maxLength={2000}
            className="w-full rounded-lg border border-[#E2E8F0] px-3 py-2 text-sm"
          />
        </div>

        {/* 14-päevane taganemine */}
        <div className="rounded-xl bg-[#FEF9C3] border border-[#FDE68A] p-4">
          <p className="text-sm font-semibold text-[#1a1a2e] mb-1">{t("consentTitle")}</p>
          <p className="text-xs text-[#78716C] mb-3">{t("consentText")}</p>
          <label className="flex items-start gap-2 text-sm text-[#1a1a2e]">
            <input
              type="checkbox"
              checked={consent}
              onChange={(e) => setConsent(e.target.checked)}
              className="mt-0.5 h-4 w-4 accent-[#0b7d79]"
            />
            <span>{t("consentCheckbox")}</span>
          </label>
        </div>

        {submitError && <p className="text-sm text-[#DC2626]">{submitError}</p>}

        <button
          type="submit"
          disabled={submitting}
          className="w-full rounded-lg bg-[#0b7d79] px-4 py-3 text-sm font-semibold text-white hover:bg-[#096b67] disabled:opacity-60"
        >
          {submitting ? t("submitting") : t("submit")}
        </button>
      </form>
    </div>
  )
}
