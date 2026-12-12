import { NextRequest, NextResponse } from "next/server"
import { medusaProxy, REGION_ID } from "@/lib/medusa-proxy"
import { isValidId } from "@/lib/validation"

type PaymentProvider = {
  id: string
}

export async function POST(req: NextRequest) {
  let body: Record<string, unknown>
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 })
  }

  const { cart_id } = body
  if (!isValidId(cart_id)) {
    return NextResponse.json({ error: "cart_id is required and must be a valid ID" }, { status: 400 })
  }

  try {
    const cartRes = await medusaProxy(`/store/carts/${cart_id}?fields=id,region_id,currency_code,completed_at`)
    if (!cartRes.ok) {
      const error = await cartRes.json()
      return NextResponse.json(error, { status: cartRes.status })
    }

    const cartData = await cartRes.json()
    // Taastatud korv võib olla juba vormistatud (completed) → storefront loob uue
    // korvi samade toodetega. (Pooleli-korvi meeldetuletuse link avab SAMA cart_id.)
    if (cartData.cart?.completed_at) {
      return NextResponse.json({ completed: true }, { status: 200 })
    }
    const regionId = cartData.cart?.region_id || REGION_ID

    const providersRes = await medusaProxy(`/store/payment-providers?region_id=${encodeURIComponent(regionId)}`)
    if (!providersRes.ok) {
      const error = await providersRes.json()
      return NextResponse.json(error, { status: providersRes.status })
    }

    const providersData = await providersRes.json()
    const providers: PaymentProvider[] = providersData.payment_providers || []
    // pp_system_default on test/manuaal-provider (auto-autoriseerib ILMA päris-makseta) —
    // kliendi-checkout PEAB kasutama päris-väravat. Eelista Montonio't, väldi system_default'i.
    // (Varem providers[0] → region tagastas system_default esimesena → päris-makse jäi tegemata.)
    const providerId =
      providers.find((p) => p.id === "pp_montonio_montonio")?.id ||
      providers.find((p) => p.id !== "pp_system_default")?.id ||
      providers[0]?.id
    if (!providerId) {
      return NextResponse.json({ error: "No payment providers are available for this region" }, { status: 400 })
    }

    // Taga kollektsioon (idempotentne: sama cart_id → sama kollektsioon).
    const collectionRes = await medusaProxy("/store/payment-collections", {
      method: "POST",
      body: JSON.stringify({ cart_id }),
    })
    if (!collectionRes.ok) {
      const error = await collectionRes.json()
      return NextResponse.json(error, { status: collectionRes.status })
    }

    const collectionData = await collectionRes.json()
    const paymentCollection = collectionData.payment_collection
    if (!paymentCollection?.id) {
      return NextResponse.json({ error: "Failed to create payment collection" }, { status: 500 })
    }

    // VÄRSKE makse-sessioon backend-route kaudu (kustuta vana + loo uus). Põhjus:
    // taastatud korvil on juba eelmise katse sessioon → store API `POST .../payment-sessions`
    // kukuks 400 "already exists" (→ "Makset EI algatatud"). Backend-route garanteerib
    // värske kehtiva Montonio URL-i, ei sõltu vana sessiooni olekust. (2026-12-12 fix.)
    const refreshRes = await medusaProxy(`/store/carts/${cart_id}/payment-refresh`, {
      method: "POST",
      body: JSON.stringify({ provider_id: providerId }),
    })
    if (!refreshRes.ok) {
      const error = await refreshRes.json()
      return NextResponse.json(error, { status: refreshRes.status })
    }

    const refreshData = await refreshRes.json()
    if (refreshData.completed) {
      return NextResponse.json({ completed: true }, { status: 200 })
    }

    // Redirect-provideritele (Montonio pangalink/kaart): backend tagastab värske paymentUrl'i.
    // Storefront suunab brauseri sinna ja EI complete'i ostukorvi enne kui makse on
    // autoriseeritud (webhook → tagasi-leht).
    return NextResponse.json(
      { provider_id: providerId, redirect_url: refreshData.redirect_url ?? null },
      { status: 200 }
    )
  } catch {
    return NextResponse.json({ error: "Failed to connect to server" }, { status: 503 })
  }
}
