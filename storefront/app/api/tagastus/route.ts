/**
 * /api/tagastus — kliendi tagastusvormi backend (TASK 2, viil 4).
 *
 * KAKS sisenemist (mõlemad tõestavad omandi):
 *   1. KIRJA-LINK: ?orderId=..&t=<signeeritud token>  (klient EI ole sisse logitud) →
 *      verifyReturnToken (HMAC JWT_SECRET, return-link.ts SSoT).
 *   2. KONTO: Authorization: Bearer <kliendi JWT> → /store/orders/{id} 200 tõestab omandi.
 *
 * GET  → vormi-andmed (tellimuse read), KUI omand tõestatud.
 * POST → loo tagastus: valideeri → laadi fotod PRIVAATSESSE bucketisse (isikuandmed!) →
 *        kutsu backend /admin/xl-order-return (teenuskonto) channel='klient'.
 *
 * HARD #8: teenuskonto kasutab kliendi NIMEL (created_by="klient:<email>") — see on
 *   olemasolev XL Admin muster, MITTE Claude'i inimese-teesklus. Klient ise esitas vormi.
 * HARD #5: object-storage + upload-guard + return-taxonomy + return-link = JAGATUD SSoT.
 * Fotod VALIKULISED: Scaleway seadistamata → vorm töötab ilma fotodeta (graceful degrade).
 */
import { NextRequest } from "next/server"
import { jsonCL } from "@/lib/json-response"
import { bearerFrom } from "@/lib/account-proxy"
import { medusaProxy } from "@/lib/medusa-proxy"
import { medusaAdminFetch } from "@/lib/medusa-admin"
import { verifyReturnToken } from "@/lib/return-link"
import { shopCurrency } from "@/lib/site-profile"
import { isReturnReasonCode, reasonRequiresDetail } from "@/lib/return-taxonomy"
import {
  isObjectStorageConfigured,
  objectStorageBucket,
  putImage,
} from "@/lib/object-storage"
import { validateUploadFile, rateLimit, clientIp } from "@/lib/upload-guard"

export const runtime = "nodejs"

const MAX_PHOTOS = 6

type OrderItem = {
  id: string
  title: string
  /** Tellitud kogus (dekoreeritud väli — *items wildcard). */
  quantity: number
  /** Neto-tagastatav = tellitud − juba tagastatud/taotletud (see on vormi `max`). */
  returnable: number
  /** Kui palju sellest tootest on juba tagastuses (taotletud või vastu võetud). */
  already_returned: number
  /** true kui returnable<=0 → vormis hall "juba tagastatud". */
  fully_returned: boolean
  thumbnail: string | null
}
type OrderSummary = {
  id: string
  display_id: number | null
  email: string | null
  currency_code: string
  items: OrderItem[]
  /** true kui MITTE ükski rida pole veel tagastatav (kõik juba tagastatud). */
  nothing_returnable: boolean
}

/** Tõesta omand: kirja-token VÕI sisse-logitud konto. { ok, email? }. */
async function verifyOwnership(
  req: NextRequest,
  orderId: string,
  token: string | null
): Promise<{ ok: boolean; email?: string | null; via?: "link" | "account" }> {
  // 1) Kirja-link (ei nõua login'it)
  if (token && verifyReturnToken(orderId, token)) {
    return { ok: true, via: "link" }
  }
  // 2) Konto (Bearer) — /store/orders/{id} õnnestub AINULT kui tellimus kuulub sellele kliendile
  const bearer = bearerFrom(req)
  if (bearer) {
    try {
      const res = await medusaProxy(`/store/orders/${encodeURIComponent(orderId)}`, {
        headers: { Authorization: `Bearer ${bearer}` },
      })
      if (res.ok) {
        const data = await res.json().catch(() => ({}))
        if (data?.order?.id === orderId) {
          return { ok: true, email: data.order.email ?? null, via: "account" }
        }
      }
    } catch {
      /* fall through → ok:false */
    }
  }
  return { ok: false }
}

/**
 * Summeeri juba-tagastatud kogus toote (order_item.id) kaupa.
 * Allikas: /admin/returns?order_id=X. return_item.quantity on PÄRIS salvestatud veerg
 * (MITTE versioonitud/dekoreeritud) → eksplitsiitne items.quantity töötab siin õigesti.
 * Loeme KÕIK tagastused, mis EI OLE tühistatud (taotletud + vastu võetud mõlemad "hõivavad" kogust).
 * Map võti = item_id (order_item.id), mille külge return_item viitab.
 */
async function fetchReturnedQtyByItem(orderId: string): Promise<Map<string, number>> {
  const map = new Map<string, number>()
  try {
    const data = await medusaAdminFetch<{ returns?: any[] }>(
      `/admin/returns?order_id=${encodeURIComponent(orderId)}` +
        `&fields=id,status,canceled_at,order_id,items.item_id,items.quantity&limit=100`
    )
    for (const ret of data?.returns || []) {
      if (ret?.canceled_at) continue // tühistatud tagastus ei hõiva kogust
      for (const ri of ret?.items || []) {
        const itemId = String(ri?.item_id || "")
        if (!itemId) continue
        const q = Number(ri?.quantity) || 0
        map.set(itemId, (map.get(itemId) || 0) + q)
      }
    }
  } catch {
    /* tagastuste lugemine ebaõnnestus → käsitle kui 0 tagastatud (konservatiivne: lubab tagastada) */
  }
  return map
}

/** Tellimuse read vormile (teenuskonto — ühtlane mõlemal auth-teel). */
async function fetchOrderSummary(orderId: string): Promise<OrderSummary | null> {
  try {
    const [data, returnedByItem] = await Promise.all([
      medusaAdminFetch<{ order?: any }>(
        // NB: items.quantity on DEKOREERITUD väli — vajab *items wildcard'i, mitte eksplitsiitset items.quantity
        // (eksplitsiitne → quantity=undefined → vorm näitaks max-kogust 0 → klient ei saaks midagi valida).
        `/admin/orders/${encodeURIComponent(orderId)}?fields=id,display_id,email,currency_code,*items`
      ),
      fetchReturnedQtyByItem(orderId),
    ])
    const o = data?.order
    if (!o?.id) return null
    const items: OrderItem[] = (o.items || []).map((it: any) => {
      const id = String(it.id)
      const ordered = Number(it.quantity) || 0
      const already = returnedByItem.get(id) || 0
      const returnable = Math.max(0, ordered - already)
      return {
        id,
        title: String(it.title || ""),
        quantity: ordered,
        already_returned: already,
        returnable,
        fully_returned: returnable <= 0,
        thumbnail: it.thumbnail || null,
      }
    })
    return {
      id: o.id,
      display_id: o.display_id ?? null,
      email: o.email ?? null,
      currency_code: o.currency_code || shopCurrency(),
      items,
      nothing_returnable: items.length > 0 && items.every((i) => i.fully_returned),
    }
  } catch {
    return null
  }
}

export async function GET(req: NextRequest) {
  const url = new URL(req.url)
  const orderId = (url.searchParams.get("orderId") || "").trim()
  const token = url.searchParams.get("t")
  if (!orderId) return jsonCL({ ok: false, error: "orderId puudub" }, { status: 400 })

  const own = await verifyOwnership(req, orderId, token)
  if (!own.ok) return jsonCL({ ok: false, error: "Ligipääs keelatud" }, { status: 403 })

  const summary = await fetchOrderSummary(orderId)
  if (!summary) return jsonCL({ ok: false, error: "Tellimust ei leitud" }, { status: 404 })

  return jsonCL({ ok: true, order: summary, photos_enabled: isObjectStorageConfigured() })
}

export async function POST(req: NextRequest) {
  // Spämmi-kaitse: per-IP kiiruspiir (5 tagastust / 10 min).
  const ip = clientIp(req.headers)
  const rl = rateLimit(`tagastus:${ip}`, 5, 10 * 60 * 1000)
  if (!rl.ok) {
    return jsonCL(
      { ok: false, error: "Liiga palju päringuid, proovige hiljem uuesti" },
      { status: 429, headers: rl.retryAfter ? { "Retry-After": String(rl.retryAfter) } : {} }
    )
  }

  let form: FormData
  try {
    form = await req.formData()
  } catch {
    return jsonCL({ ok: false, error: "Vigane vorm" }, { status: 400 })
  }

  const orderId = String(form.get("orderId") || "").trim()
  const token = form.get("t") != null ? String(form.get("t")) : null
  if (!orderId) return jsonCL({ ok: false, error: "orderId puudub" }, { status: 400 })

  const own = await verifyOwnership(req, orderId, token)
  if (!own.ok) return jsonCL({ ok: false, error: "Ligipääs keelatud" }, { status: 403 })

  // ── Valideeri põhjus (SSoT return-taxonomy) ──
  const reasonCode = String(form.get("reason_code") || "").trim()
  if (!isReturnReasonCode(reasonCode)) {
    return jsonCL({ ok: false, error: "Vali tagastuse põhjus" }, { status: 400 })
  }
  const reasonDetailRaw = form.get("reason_detail")
  const reasonDetail = reasonDetailRaw != null ? String(reasonDetailRaw).slice(0, 2000).trim() : null
  if (reasonRequiresDetail(reasonCode) && !reasonDetail) {
    return jsonCL({ ok: false, error: "Põhjus 'muu' nõuab selgitust" }, { status: 400 })
  }

  // ── Read (id + kogus) ──
  let items: Array<{ id: string; quantity: number }> = []
  try {
    const raw = JSON.parse(String(form.get("items") || "[]"))
    if (Array.isArray(raw)) {
      items = raw
        .map((i: any) => ({ id: String(i?.id || "").trim(), quantity: Number(i?.quantity) }))
        .filter((i) => i.id && i.quantity > 0)
    }
  } catch {
    /* items jääb tühjaks → allpool 400 */
  }
  if (!items.length) {
    return jsonCL({ ok: false, error: "Vali vähemalt üks toode ja kogus" }, { status: 400 })
  }

  const consentWithdrawal = String(form.get("consent_withdrawal") || "") === "1"
  const customerNote = form.get("customer_note") != null ? String(form.get("customer_note")).slice(0, 2000).trim() : null

  // Kliendi e-post: konto-teelt tõestatud, muidu tellimuse e-post.
  const summary = await fetchOrderSummary(orderId)
  const customerEmail = own.email || summary?.email || null

  // ── Server-poole neto-kogus valideerimine (kaitse, kui klient möödub UI max-piirist) ──
  // Backend /admin/xl-order-return checkReturnableQuantities on LÕPLIK 409-värav, aga
  // valideerime siin ka selgema vea + kooskõla vormiga (netokogus = tellitud − juba tagastatud).
  if (summary) {
    const byId = new Map(summary.items.map((i) => [i.id, i]))
    for (const req of items) {
      const si = byId.get(req.id)
      if (!si) {
        return jsonCL({ ok: false, error: "Toodet ei leitud tellimusest" }, { status: 400 })
      }
      if (req.quantity > si.returnable) {
        return jsonCL(
          {
            ok: false,
            error:
              si.returnable <= 0
                ? `"${si.title}" on juba tagastatud`
                : `"${si.title}" — tagastatav kogus on maksimaalselt ${si.returnable}`,
          },
          { status: 400 }
        )
      }
    }
  }

  // ── Fotod → PRIVAATNE bucket (isikuandmed). Valikuline + graceful degrade. ──
  const photoRefs: Array<{ key: string; bucket: string; content_type: string; bytes: number }> = []
  const photoErrors: string[] = []
  if (isObjectStorageConfigured()) {
    const files = form.getAll("photos").filter((f): f is File => f instanceof File && f.size > 0)
    const privateBucket = objectStorageBucket("private")
    const ts = Date.now()
    let idx = 0
    for (const file of files.slice(0, MAX_PHOTOS)) {
      // Valideeri ÜKS kaupa (sama SSoT upload-guard) — ehita ühe-väljaline FormData.
      const one = new FormData()
      one.set("image", file)
      const v = await validateUploadFile(one, "image")
      if (!v.ok) {
        photoErrors.push(`${file.name || "foto"}: ${(v as { error: string }).error}`)
        continue
      }
      const okv = v as { ok: true; buffer: Buffer }
      try {
        const key = `rma/${orderId}/${ts}-${idx}.webp`
        const put = await putImage({ key, data: okv.buffer, visibility: "private" })
        photoRefs.push({
          key: put.key,
          bucket: privateBucket || "",
          content_type: "image/webp",
          bytes: put.bytes,
        })
        idx++
      } catch (e) {
        photoErrors.push(`${file.name || "foto"}: üleslaadimine ebaõnnestus`)
      }
    }
  }

  // ── Loo tagastus backendis (teenuskonto, kliendi nimel) ──
  try {
    const result = await medusaAdminFetch<{ ok: boolean; return_id?: string; error?: string }>(
      "/admin/xl-order-return",
      {
        method: "POST",
        body: {
          order_id: orderId,
          items,
          reason_code: reasonCode,
          reason_detail: reasonDetail,
          consent_withdrawal: consentWithdrawal,
          channel: "klient",
          customer_note: customerNote,
          customer_email: customerEmail,
          created_by: customerEmail ? `klient:${customerEmail}` : "klient",
          photos: photoRefs,
        },
      }
    )
    return jsonCL({
      ok: true,
      return_id: result.return_id,
      photos: photoRefs.length,
      photo_errors: photoErrors.length ? photoErrors : undefined,
    })
  } catch (e) {
    const status = (e as any)?.status === 409 ? 409 : 502
    return jsonCL({ ok: false, error: (e as Error).message || "Tagastuse loomine ebaõnnestus" }, { status })
  }
}
