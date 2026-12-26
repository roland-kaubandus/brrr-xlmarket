import { NextRequest, NextResponse } from "next/server"
import { medusaProxy } from "@/lib/medusa-proxy"
import { isValidId, isValidEmail } from "@/lib/validation"
import { resolveB2bBuyer } from "@/lib/b2b-validate"
import { b2bMessage } from "@/lib/b2b-messages"

export const runtime = "nodejs"

export async function POST(req: NextRequest) {
  let body: Record<string, unknown>
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 })
  }

  const { cart_id, email, shipping_address, billing_address, metadata } = body

  if (!isValidId(cart_id)) {
    return NextResponse.json({ error: "cart_id is required and must be a valid ID" }, { status: 400 })
  }
  if (!isValidEmail(email)) {
    return NextResponse.json({ error: "Valid email is required" }, { status: 400 })
  }
  if (!shipping_address || typeof shipping_address !== "object") {
    return NextResponse.json({ error: "shipping_address is required" }, { status: 400 })
  }

  // Cart-metadata whitelist (D1 ettevõte + D2 keel + uudiskirja opt-out) — EI aktsepteeri suvalisi võtmeid kliendilt.
  // Medusa kopeerib cart.metadata → order.metadata complete'il → arve resolveBuyer/resolveLocale + order-placed
  // uudiskirja-hook (marketing_opt_out==="1" → EI salvesta nõusolekut) loeb.
  // marketing_opt_out PEAB siin olema — muidu kassas märgitud opt-out ei jõua order.metadata'sse ja
  // loobunud ostja saaks ikkagi uudiskirja nõusoleku (vt order-placed.ts optedOut-kontroll).
  // B2B kontrolli tulemus (company_name_source/company_vat_vies/b2b_check_status) — andmete õigsus,
  // KM-i EI muuda (kõigile 24%). XL Admin kuvab 'andmed kontrollimata' kui b2b_check_status != verified.
  // delivery_note (moodul 6) = kliendi märkus kullerile → order.metadata, XL Admin + tarnija-tellimus loeb.
  const META_KEYS = ["locale", "company_name", "company_reg", "company_vat", "company_name_source", "company_vat_vies", "b2b_check_status", "marketing_opt_out", "delivery_note"] as const
  const safeMeta: Record<string, string> = {}
  if (metadata && typeof metadata === "object") {
    for (const k of META_KEYS) {
      const v = (metadata as Record<string, unknown>)[k]
      if (typeof v === "string" && v.trim()) safeMeta[k] = v.trim().slice(0, 200)
    }
  }
  const locale = safeMeta.locale || "et"

  // ⭐ SERVERI-POOLNE B2B-JÕUSTUS (Tarmo p4, HARD RULE #16): nimi tuleb ALLIKAST, MITTE kliendilt.
  // Käsitsi saadetud vale nimega päring → nimi ASENDATAKSE autoriteetse omaga (äriregister/VIES)
  // või tellimus lükatakse tagasi (olematu reg-kood / kehtetu KMKR / nime-mittevaste).
  // Allikas maas → läbi, b2b_check_status='unchecked'. KM-i EI muuda (kõigile 24%).
  let billingCompanyOverride: string | null = null
  const isCompanyOrder =
    !!safeMeta.company_name || !!safeMeta.company_reg || !!safeMeta.company_vat ||
    !!(billing_address && typeof billing_address === "object" && (billing_address as Record<string, unknown>).company)
  if (isCompanyOrder) {
    const resolution = await resolveB2bBuyer({
      providedName: safeMeta.company_name || (billing_address as Record<string, unknown> | undefined)?.company as string | undefined,
      regCode: safeMeta.company_reg,
      vat: safeMeta.company_vat,
    })
    if (!resolution.ok) {
      const failed = resolution as Extract<typeof resolution, { ok: false }>
      return NextResponse.json({ error: b2bMessage(locale, failed.errorKey) }, { status: 422 })
    }
    // Autoriteetne nimi kirjutab kliendi oma ÜLE (allikas maas → jääb kliendi oma, märge 'unchecked').
    safeMeta.company_name = resolution.companyName
    safeMeta.company_name_source = resolution.nameSource
    safeMeta.company_vat_vies = resolution.vatVerdict
    safeMeta.b2b_check_status = resolution.checkStatus
    if (resolution.regCode) safeMeta.company_reg = resolution.regCode
    else delete safeMeta.company_reg
    if (resolution.vat) safeMeta.company_vat = resolution.vat
    else delete safeMeta.company_vat
    billingCompanyOverride = resolution.companyName || null
  }

  // billing_address.company sünkroonitud autoriteetse nimega (arve resolveBuyer loeb seda).
  const resolvedBilling =
    billingCompanyOverride && billing_address && typeof billing_address === "object"
      ? { ...(billing_address as Record<string, unknown>), company: billingCompanyOverride }
      : billing_address || shipping_address

  try {
    // Update cart with customer info
    const updateRes = await medusaProxy(`/store/carts/${cart_id}`, {
      method: "POST",
      body: JSON.stringify({
        email,
        shipping_address,
        billing_address: resolvedBilling,
        ...(Object.keys(safeMeta).length ? { metadata: safeMeta } : {}),
      }),
    })

    if (!updateRes.ok) {
      const err = await updateRes.json()
      return NextResponse.json(err, { status: updateRes.status })
    }

    return NextResponse.json(await updateRes.json())
  } catch {
    return NextResponse.json({ error: "Failed to connect to server" }, { status: 503 })
  }
}
