"use client"

import Image from "next/image"
import Link from "@/components/SafeLink"
import { useEffect, useState, useCallback } from "react"
import { usePathname } from "next/navigation"
import { formatPrice } from "@/lib/medusa"
import { getProductTitle } from "@/lib/meilisearch"
import { parseVatNumber, EU_COUNTRY_CODES, companyNamesMatch } from "@/lib/b2b-validate"
import { b2bMessage } from "@/lib/b2b-messages"
import posthog from "posthog-js"
import { trackBeginCheckout, trackPurchase, type TrackItem } from "@/lib/track"

type CartItem = {
  id: string
  title: string
  quantity: number
  unit_price: number
  total: number
  // variant_id — vaja taastatud (completed) korvi uuesti-ehitamiseks samade toodetega.
  variant_id: string | null
  // Denormaliseeritud line-item väljad (cart-query trimmitud `*items` peale, cart-stall fix).
  // Nested item.variant.product.* EI ole enam saadaval. (thumbnail-fix 2026-06-10, checkout-summary)
  thumbnail: string | null
  product_title: string | null
  // Meili-rikastatud lokaliseeritud nimed (/api/cart GET lisab). title_et puudu → EN-fallback.
  title_et?: string | null
  title_en_clean?: string | null
  title_en?: string | null
}

type Cart = {
  id: string
  items: CartItem[]
  total: number
  subtotal: number
  tax_total: number
  shipping_total: number
  currency_code: string
  // Täidetud kui korv on juba vormistatud (tellimus tehtud). Taastatud korv →
  // uus korv samade toodetega (vt handleSubmit completed-värav).
  completed_at: string | null
}

type ShippingOption = {
  id: string
  name: string
  amount: number
}

// 2d: segakorvi split-saadetised (oma ladu + dropship), KUVA-only (tellimuse summa jääb korvi summa).
type Shipment = {
  kind: "own" | "dropship"
  label_et: string
  line_count: number
  units: number
  items: { sku: string | null; quantity: number }[]
  shipping_price_cents: number | null
  placeholder: boolean
}

type FormData = {
  first_name: string
  last_name: string
  email: string
  phone: string
  address_1: string
  address_2: string // korter / korruse nr (valikuline, moodul 6)
  city: string
  postal_code: string
  country_code: string
  delivery_note: string // märkus kullerile (valikuline, moodul 6)
  // D1 "Ostan ettevõttena" — ettevõtte-ostja (nimi + reg-kood + KMKR). Jõuab arvele
  // order.metadata.company_* + billing_address.company kaudu (vt invoice-view.ts resolveBuyer).
  is_company: boolean
  company_name: string
  company_reg: string // Eesti äriregistri kood, 8 numbrit
  company_vat: string // KMKR number, EE + 9 numbrit (valikuline — kõik firmad pole KM-kohustuslased)
  // Ostja soft opt-in (ESS §103¹ õigustatud huvi): OSTU järel saadame sarnaste toodete pakkumisi,
  // KUI ostja EI märgi "ei soovi pakkumisi". Opt-OUT mudel → vaikimisi false (= pakkumised lubatud).
  marketing_opt_out: boolean
}

const initialForm: FormData = {
  first_name: "",
  last_name: "",
  email: "",
  phone: "",
  address_1: "",
  address_2: "",
  city: "",
  postal_code: "",
  country_code: "ee",
  delivery_note: "",
  is_company: false,
  company_name: "",
  company_reg: "",
  company_vat: "",
  marketing_opt_out: false,
}

// Uudiskirja kogumise lipp (vaikimisi OFF). Soft opt-in tekst + opt-out kast kuvatakse AINULT kui
// lipp sees. Kogumine aktiveerub alles pärast privaatsuspoliitika otseturunduse punkti heakskiitu.
const NEWSLETTER_ENABLED = process.env.NEXT_PUBLIC_NEWSLETTER_ENABLED === "true"

const inputClass = "w-full border border-[#E2E8F0] rounded-lg px-3 py-2.5 text-[13px] text-[#1a1a2e] bg-white focus:outline-none focus:border-[#0ea5a0] focus:ring-1 focus:ring-[#0ea5a0]/20 transition-colors"
const labelClass = "block text-[12px] font-medium text-[#64748B] mb-1.5"

export default function CheckoutPage() {
  const pathname = usePathname()
  const locale = pathname.split('/')[1] === 'en' ? 'en' : 'et'
  const [cart, setCart] = useState<Cart | null>(null)
  const [shippingOptions, setShippingOptions] = useState<ShippingOption[]>([])
  const [selectedShipping, setSelectedShipping] = useState<string>("")
  // Moodul 6: segakorv (tooteid eri ladudest) → teade "osa eraldi pakis kulleriga".
  const [mixedMessage, setMixedMessage] = useState<string | null>(null)
  // 2d: split-saadetised (oma ladu + dropship) — KUVA-only, näidatakse kui > 1 saadetis.
  const [shipments, setShipments] = useState<Shipment[] | null>(null)
  const [form, setForm] = useState<FormData>(initialForm)
  const [loading, setLoading] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  const [step, setStep] = useState<"form" | "confirm" | "done">("form")
  const [error, setError] = useState<string | null>(null)
  const [orderId, setOrderId] = useState<string | null>(null)
  // B2B andmete kontroll (andmete õigsus — KM-i EI muuda, kõigile 24%). SSoT = lib/b2b-validate.ts.
  // reg: äriregister (EE registrikood → firma nimi). vat: VIES (EL KMKR kehtivus). Teenus maas → "unchecked".
  type RegState = "idle" | "checking" | "found" | "notfound" | "unchecked" | "badformat"
  type VatState = "idle" | "checking" | "valid" | "invalid" | "unchecked" | "badformat"
  const [regCheck, setRegCheck] = useState<{ state: RegState; name: string | null }>({ state: "idle", name: null })
  const [vatCheck, setVatCheck] = useState<{ state: VatState; name: string | null }>({ state: "idle", name: null })

  const fetchCart = useCallback(async () => {
    const cartId = localStorage.getItem("xlmarket_cart_id")
    if (!cartId) {
      setLoading(false)
      return
    }

    try {
      const res = await fetch(`/api/cart?cart_id=${encodeURIComponent(cartId)}`)
      if (!res.ok) {
        if (res.status === 404) localStorage.removeItem("xlmarket_cart_id")
        setLoading(false)
        return
      }
      const data = await res.json()
      setCart(data.cart)

      // Fetch shipping options
      const shipRes = await fetch(`/api/cart/shipping?cart_id=${encodeURIComponent(cartId)}`)
      if (shipRes.ok) {
        const shipData = await shipRes.json()
        const options = shipData.shipping_options || []
        setShippingOptions(options)
        setMixedMessage(shipData.mixed ? (shipData.mixed_message || null) : null)
        setShipments(
          Array.isArray(shipData.shipments) && shipData.shipments.length > 1 ? shipData.shipments : null
        )
        if (options.length > 0) setSelectedShipping(options[0].id)
      } else {
        setError(locale === "et" ? "Tarneviiside laadimine ebaõnnestus. Palun proovi lehte värskendada." : "Failed to load shipping options. Please try refreshing the page.")
      }
    } catch {
      setError(locale === "et" ? "Ostukorvi laadimine ebaõnnestus" : "Failed to load cart")
    } finally {
      setLoading(false)
    }
  }, [locale])

  useEffect(() => {
    fetchCart()
  }, [fetchCart])

  // B2B registrikood → äriregister (ametlik allikas → firma nimi). Debounce 600ms.
  // EE-firma puhul (KMKR puudub / EE-KMKR) on reg AUTORITEET → nimi täidetakse ALLIKAST ja
  // KIRJUTATAKSE ostja oma ÜLE (nimi EI tule ostjalt — Tarmo nõue). notfound → nimi tühjendatakse.
  // Välisfirma (mitte-EE KMKR) → KMKR on autoriteet, reg ei puutu nime. Teenus maas → "unchecked".
  useEffect(() => {
    if (!form.is_company) { setRegCheck({ state: "idle", name: null }); return }
    const code = form.company_reg.trim()
    if (!code) { setRegCheck({ state: "idle", name: null }); return }
    if (!/^\d{8}$/.test(code)) { setRegCheck({ state: "badformat", name: null }); return }
    const pv = form.company_vat.trim() ? parseVatNumber(form.company_vat, "EE") : null
    const foreign = !!pv && pv.countryCode !== "EE"
    let cancelled = false
    setRegCheck({ state: "checking", name: null })
    const t = setTimeout(async () => {
      try {
        const res = await fetch("/api/b2b/validate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "reg", value: code }),
        })
        const data = await res.json()
        if (cancelled) return
        const r = data.result
        if (!r?.checked) { setRegCheck({ state: "unchecked", name: null }); return }
        if (!r.found) {
          setRegCheck({ state: "notfound", name: null })
          if (!foreign) setForm((prev) => (prev.company_name ? { ...prev, company_name: "" } : prev))
          return
        }
        setRegCheck({ state: "found", name: r.name })
        // Nimi ALLIKAST — kirjuta ostja oma ÜLE (ei tule ostjalt). Ainult kui reg on autoriteet.
        if (r.name && !foreign) setForm((prev) => (prev.company_name === r.name ? prev : { ...prev, company_name: r.name }))
      } catch {
        if (!cancelled) setRegCheck({ state: "unchecked", name: null })
      }
    }, 600)
    return () => { cancelled = true; clearTimeout(t) }
  }, [form.company_reg, form.company_vat, form.is_company])

  // B2B KMKR → VIES (EL KMKR kehtivus + nimi allikast). Debounce 700ms. Lubab iga EL riigi KMKR-i
  // (EE + välisfirma). Teenus maas → "unchecked" (tellimus läheb siiski läbi).
  useEffect(() => {
    if (!form.is_company) { setVatCheck({ state: "idle", name: null }); return }
    const raw = form.company_vat.trim()
    if (!raw) { setVatCheck({ state: "idle", name: null }); return }
    const parsed = parseVatNumber(raw, "EE")
    if (!parsed || !EU_COUNTRY_CODES.includes(parsed.countryCode as (typeof EU_COUNTRY_CODES)[number])) {
      setVatCheck({ state: "badformat", name: null }); return
    }
    let cancelled = false
    setVatCheck({ state: "checking", name: null })
    const t = setTimeout(async () => {
      try {
        const res = await fetch("/api/b2b/validate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "vat", value: raw }),
        })
        const data = await res.json()
        if (cancelled) return
        const r = data.result
        if (!r?.checked) { setVatCheck({ state: "unchecked", name: null }); return }
        setVatCheck(r.valid ? { state: "valid", name: r.name } : { state: "invalid", name: null })
        // Välisfirma: KMKR on autoriteet → nimi VIES-ist, kirjuta ostja oma ÜLE. valid aga nimi puudub
        // (mõni riik varjab) → jäta nimi puutumata (server märgib 'kontrollimata').
        if (parsed.countryCode !== "EE" && r.valid && r.name) {
          setForm((prev) => (prev.company_name === r.name ? prev : { ...prev, company_name: r.name }))
        }
      } catch {
        if (!cancelled) setVatCheck({ state: "unchecked", name: null })
      }
    }, 700)
    return () => { cancelled = true; clearTimeout(t) }
  }, [form.company_vat, form.is_company])

  function updateField(field: keyof FormData, value: string) {
    setForm((prev) => ({ ...prev, [field]: value }))
    setError(null)
  }

  // B2B kontrolli tagasiside ühe välja all (reg/vat). Teade + toon locale-profiilist (b2bMessage).
  // data-b2b-* atribuudid = Playwright-sihtimiseks. ok=roheline, err=punane, warn=kollakas, checking=hall.
  function renderCheckFeedback(kind: "reg" | "vat") {
    const c = kind === "reg" ? regCheck : vatCheck
    if (c.state === "idle") return null
    const map = {
      reg: { checking: "checking", found: "regFound", notfound: "regNotFound", unchecked: "regUnchecked", badformat: "regBadFormat" },
      vat: { checking: "checking", valid: "vatValid", invalid: "vatInvalid", unchecked: "vatUnchecked", badformat: "vatBadFormat" },
    } as const
    const tone: Record<string, "ok" | "err" | "warn" | "muted"> = {
      checking: "muted", found: "ok", valid: "ok", notfound: "err", invalid: "err", badformat: "err", unchecked: "warn",
    }
    const key = (map[kind] as Record<string, Parameters<typeof b2bMessage>[1]>)[c.state]
    if (!key) return null
    const t = tone[c.state] || "muted"
    const color = t === "ok" ? "#15803d" : t === "err" ? "#dc2626" : t === "warn" ? "#b45309" : "#94A3B8"
    return (
      <p className="mt-1 text-[11px]" style={{ color }} data-b2b-feedback={kind} data-b2b-state={c.state}>
        {b2bMessage(locale, key, { name: c.name })}
      </p>
    )
  }

  // B2B nime-luku tuletised: nimi tuleb ALLIKAST (äriregister EE / VIES välisfirma), EI ostjalt.
  // Lukus kui autoriteetne nimi käes; käsitsi lubatud AINULT kui allikas maas (fallback, 'kontrollimata').
  const parsedVatForm = form.company_vat.trim() ? parseVatNumber(form.company_vat, "EE") : null
  const isForeignForm = !!parsedVatForm && parsedVatForm.countryCode !== "EE"
  const nameAuthorityCheck = isForeignForm ? vatCheck : regCheck
  const nameLocked = isForeignForm
    ? vatCheck.state === "valid" && !!vatCheck.name
    : regCheck.state === "found" && !!regCheck.name
  const nameSourceDown = nameAuthorityCheck.state === "unchecked"
  const nameEditable = !nameLocked // ostja saab nime sisestada, kuni allikas selle lukustab

  function validateForm(): string | null {
    if (!form.first_name.trim()) return locale === "et" ? "Eesnimi on kohustuslik" : "First name is required"
    if (!form.last_name.trim()) return locale === "et" ? "Perekonnanimi on kohustuslik" : "Last name is required"
    if (!form.email.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email)) return locale === "et" ? "Sisesta kehtiv e-post" : "A valid email address is required"
    if (!form.phone.trim() || !/^[\d\s+()-]{7,20}$/.test(form.phone.trim())) return locale === "et" ? "Sisesta kehtiv telefoninumber" : "Please enter a valid phone number"
    if (!form.address_1.trim()) return locale === "et" ? "Aadress on kohustuslik" : "Address is required"
    if (!form.city.trim()) return locale === "et" ? "Linn on kohustuslik" : "City is required"
    if (!form.postal_code.trim() || !/^\d{5}$/.test(form.postal_code.trim())) return locale === "et" ? "Postiindeks peab olema 5-kohaline number" : "Postal code must be a 5-digit number"
    // D1/B2B ettevõtte-ostja. KM-i EI muuda — kõigile 24% Eesti KM (ka välisfirmale).
    // EE-firma: registrikood (8 numbrit) kohustuslik + äriregistrist nimi. Välisfirma (mitte-EE KMKR
    // antud): registrikood valikuline. KMKR lubatud iga EL riigi oma; kontrollitakse VIES-ist andmete
    // õigsuseks. Definitiivne VIES-invalid / äriregistrist-puudu (teenus üleval) → blokeeri selge teatega.
    // Teenus maas (regCheck/vatCheck "unchecked") → EI blokeeri (tellimus läheb läbi, märge XL Adminis).
    if (form.is_company) {
      if (!form.company_name.trim()) return locale === "et" ? "Ettevõtte nimi on kohustuslik" : "Company name is required"
      const vatRaw = form.company_vat.trim()
      const parsedVat = vatRaw ? parseVatNumber(vatRaw, "EE") : null
      const isForeign = !!parsedVat && parsedVat.countryCode !== "EE"
      const reg = form.company_reg.trim()
      if (!isForeign) {
        // EE-firma: registrikood kohustuslik. Puudub/vigane → ei saa firmana tellida (osta eraisikuna).
        if (!/^\d{8}$/.test(reg)) return b2bMessage(locale, "regRequired")
      } else if (reg && !/^\d{8}$/.test(reg)) {
        return locale === "et" ? "Registrikood peab olema 8-kohaline number" : "Registry code must be an 8-digit number"
      }
      if (vatRaw) {
        if (!parsedVat || !EU_COUNTRY_CODES.includes(parsedVat.countryCode as (typeof EU_COUNTRY_CODES)[number])) {
          return b2bMessage(locale, "vatBadFormat")
        }
        if (vatCheck.state === "invalid") return b2bMessage(locale, "vatInvalid")
      }
      if (!isForeign && regCheck.state === "notfound") return b2bMessage(locale, "regNotFound")
      // KMKR peab kuuluma SAMALE firmale kui registrikood (VIES-nimi = äriregistri nimi).
      if (!isForeign && regCheck.state === "found" && regCheck.name && vatCheck.state === "valid" && vatCheck.name
          && !companyNamesMatch(regCheck.name, vatCheck.name)) {
        return b2bMessage(locale, "nameMismatch")
      }
    }
    return null
  }

  // Taastatud (completed) korv → loo UUS korv samade toodetega, vaheta localStorage.
  // Tagastab uue cart_id või null. (Tarmo 2026-12-12: "kui korv on completed → uus korv
  // samade toodetega".) Kasutatud nii enne-kassa väravas kui makse-sammu turvavõrgus.
  async function buildFreshCartFromItems(items: CartItem[]): Promise<string | null> {
    try {
      const res = await fetch("/api/cart", { method: "POST" })
      if (!res.ok) return null
      const { cart: newCart } = await res.json()
      if (!newCart?.id) return null
      for (const it of items) {
        if (!it.variant_id) continue
        await fetch("/api/cart/items", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ cart_id: newCart.id, variant_id: it.variant_id, quantity: it.quantity }),
        })
      }
      localStorage.setItem("xlmarket_cart_id", newCart.id)
      return newCart.id
    } catch {
      return null
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!cart) return

    // Completed-värav: taastatud korv võib olla juba vormistatud (completed_at) → EI saa
    // uuesti kassat läbida. Loo sama sisuga uus korv ja palu kliendil uuesti kinnitada.
    if (cart.completed_at) {
      setSubmitting(true)
      const newId = await buildFreshCartFromItems(cart.items)
      setSubmitting(false)
      if (newId) {
        await fetchCart()
        setError(locale === "et"
          ? "See korv oli juba vormistatud. Valmistasime sama sisuga uue korvi — palun vajuta uuesti «Kinnita ja maksa»."
          : "This cart was already completed. We prepared a new cart with the same items — please click «Confirm and pay» again.")
      } else {
        setError(locale === "et"
          ? "Uue korvi loomine ebaõnnestus. Palun värskenda lehte."
          : "Failed to create a new cart. Please refresh the page.")
      }
      return
    }

    const validationError = validateForm()
    if (validationError) {
      setError(validationError)
      return
    }

    setSubmitting(true)
    setError(null)
    posthog.capture("checkout_started", {
      cart_id: cart.id,
      item_count: cart.items.length,
      total: cart.total,
      currency: cart.currency_code,
    })
    // GA4 + Meta Pixel (consent-gated, no-op ilma ID-ta). Hinnad sentides → /100.
    const checkoutItems: TrackItem[] = cart.items.map((i) => ({ id: i.variant_id || i.id, name: i.title, price: i.unit_price / 100, quantity: i.quantity }))
    trackBeginCheckout(cart.total / 100, cart.currency_code, checkoutItems)

    try {
      // Step 1: Set customer info + address
      const shippingAddress = {
        first_name: form.first_name,
        last_name: form.last_name,
        phone: form.phone,
        address_1: form.address_1,
        address_2: form.address_2 || undefined,
        city: form.city,
        postal_code: form.postal_code,
        country_code: form.country_code,
      }
      // D1 ettevõtte-ostja: company nimi läheb billing_address.company (Medusa standardväli),
      // reg-kood + KMKR order.metadata'sse (neil pole Medusa standardkodu) → arve resolveBuyer loeb.
      // D2 tellimuse keel → metadata.locale (arve + kinnituskiri selles keeles). Metadata pannakse
      // cart'ile ENNE panka-suunamist → Medusa kopeerib cart.metadata → order.metadata complete'il,
      // seega säilib nii otsemakse (Step 4) kui Montonio-redirect-tagasi-tee korral.
      const isCompany = form.is_company && form.company_name.trim()
      const vatNorm = form.company_vat.trim().toUpperCase().replace(/[\s.\-]/g, "")
      const metadata: Record<string, string> = { locale }
      // Moodul 6: märkus kullerile (Medusa aadressil pole standardvälja) → order.metadata.delivery_note.
      if (form.delivery_note.trim()) metadata.delivery_note = form.delivery_note.trim()
      if (isCompany) {
        metadata.company_name = form.company_name.trim()
        if (form.company_reg.trim()) metadata.company_reg = form.company_reg.trim()
        if (vatNorm) metadata.company_vat = vatNorm
        // B2B kontrolli tulemus order.metadata'sse (andmete õigsus — KM-i EI muuda). XL Admin kuvab
        // 'andmed kontrollimata' kui b2b_check_status != verified. company_name_source: kas nimi tuli
        // äriregistrist (allikas) või käsitsi; company_vat_vies: VIES-verdikt sisestatud KMKR-ile.
        const nameFromReg = regCheck.state === "found" && !!regCheck.name && form.company_name.trim() === regCheck.name.trim()
        metadata.company_name_source = nameFromReg ? "ariregister" : "manual"
        if (vatNorm) metadata.company_vat_vies = vatCheck.state === "valid" ? "valid" : vatCheck.state === "invalid" ? "invalid" : "unchecked"
        const anyBad = regCheck.state === "notfound" || (!!vatNorm && vatCheck.state === "invalid")
        const anyDown = regCheck.state === "unchecked" || (!!vatNorm && vatCheck.state === "unchecked")
        metadata.b2b_check_status = anyBad ? "invalid" : anyDown ? "unchecked" : "verified"
      }
      // Ostja soft opt-in (osa A): kui ostja märkis "ei soovi pakkumisi" → opt-out lipp order.metadata'sse.
      // order-placed.ts loeb seda: puudub → lisa purchase-nõusolek (v.a loobunu); '1' → vahele.
      if (NEWSLETTER_ENABLED && form.marketing_opt_out) metadata.marketing_opt_out = "1"
      const billingAddress = isCompany
        ? { ...shippingAddress, company: form.company_name.trim() }
        : undefined

      const checkoutRes = await fetch("/api/cart/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          cart_id: cart.id,
          email: form.email,
          shipping_address: shippingAddress,
          ...(billingAddress ? { billing_address: billingAddress } : {}),
          metadata,
        }),
      })

      if (!checkoutRes.ok) {
        posthog.capture("checkout_failed", { step: "customer_info", cart_id: cart.id })
        setError(locale === "et" ? "Kliendiandmete salvestamine ebaõnnestus" : "Failed to save customer details")
        setSubmitting(false)
        return
      }

      // Pooleli jäetud korvi püüdmine (osa B): e-post sisestatud + tellimus veel pooleli → salvesta
      // korv (meeldetuletus 1h + 24h, kui tellimus ei lõpetata). MITTE-blokeeriv: viga EI peata kassat.
      // Backend väravdab NEWSLETTER_COLLECTION_ENABLED lipuga. Ostu-nõusolek läheb eraldi order-placed'is.
      if (NEWSLETTER_ENABLED) {
        try {
          await fetch("/api/newsletter/cart-capture", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ cart_id: cart.id, email: form.email, locale }),
          })
        } catch {
          /* vaikne — korvi-püüdmine on kõrvaltegevus, ei mõjuta kassat */
        }
      }

      // Step 2: Set shipping method
      if (selectedShipping) {
        const shipRes = await fetch("/api/cart/shipping", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            cart_id: cart.id,
            option_id: selectedShipping,
          }),
        })

        if (!shipRes.ok) {
          posthog.capture("checkout_failed", { step: "shipping", cart_id: cart.id })
          setError(locale === "et" ? "Tarneviisi valimine ebaõnnestus" : "Failed to select shipping method")
          setSubmitting(false)
          return
        }
      }

      // Step 3: Create payment collection/session
      const paymentRes = await fetch("/api/cart/payment", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cart_id: cart.id }),
      })

      if (!paymentRes.ok) {
        posthog.capture("checkout_failed", { step: "payment", cart_id: cart.id })
        // LAOSEISU-VÄRAV (backend 409 insufficient_stock): toode sai makse-eelselt otsa /
        // kogus ei mahu enam → näita TÄPSELT, mis toode + saadaolev kogus, värskenda korv.
        let stockMsg = ""
        try {
          const errData = await paymentRes.json()
          if (errData?.error === "insufficient_stock" && Array.isArray(errData.items) && errData.items.length) {
            const names = (errData.items as { title?: string; available?: number }[])
              .map((it) => locale === "et"
                ? `«${it.title || "toode"}» (saadaval ${it.available ?? 0} tk)`
                : `"${it.title || "item"}" (${it.available ?? 0} in stock)`)
              .join(", ")
            stockMsg = locale === "et"
              ? `Laoseis muutus: ${names}. Sinu kontolt ei võetud raha. Palun vähenda kogust või eemalda toode ostukorvist ja proovi uuesti.`
              : `Stock changed: ${names}. No money was taken from your account. Please reduce the quantity or remove the item from your cart and try again.`
            await fetchCart()
          }
        } catch { /* keha puudub / mitte-JSON → üldine teade */ }
        // Selge + rahustav: see samm on ENNE panka-suunamist (payment prepare,
        // /api/cart/payment loob AINULT makse-kollektsiooni + sessiooni, EI liiguta
        // raha) → "raha EI võetud" on korrektne. Korv säilib (localStorage.removeItem
        // ainult õnnestumisel) → klient saab kohe uuesti proovida.
        setError(stockMsg || (locale === "et"
          ? "Makset EI algatatud — sinu kontolt ei võetud raha. Palun proovi uuesti mõne minuti pärast või vali teine makseviis."
          : "Payment was not started — no money was taken from your account. Please try again in a few minutes or choose another payment method."))
        setSubmitting(false)
        return
      }

      // Step 3b: Redirect-provider (Montonio) → suuna pangalingile.
      // Ostukorvi EI complete'i siin — makse autoriseeritakse Montonio juures,
      // webhook teavitab backendi, tagasi-leht (/tellimus/tagasi) lõpetab tellimuse.
      const paymentData = await paymentRes.json()

      // Step 3a: Turvavõrk — kui backend tuvastas, et korv on juba vormistatud
      // (completed_at), siis EI saa maksta → loo sama sisuga uus korv ja palu uuesti.
      // (Enne-kassa värav püüab selle enamasti juba, aga korv võib completed'uda
      // kahe sammu vahel — nt teine vaheleht.)
      if (paymentData.completed) {
        const newId = await buildFreshCartFromItems(cart.items)
        setSubmitting(false)
        if (newId) {
          await fetchCart()
          setError(locale === "et"
            ? "See korv oli juba vormistatud. Valmistasime sama sisuga uue korvi — palun vajuta uuesti «Kinnita ja maksa»."
            : "This cart was already completed. We prepared a new cart with the same items — please click «Confirm and pay» again.")
        } else {
          setError(locale === "et"
            ? "Uue korvi loomine ebaõnnestus. Palun värskenda lehte."
            : "Failed to create a new cart. Please refresh the page.")
        }
        return
      }

      if (paymentData.redirect_url) {
        localStorage.setItem("xlmarket_cart_id", cart.id)
        localStorage.setItem("xlmarket_checkout_email", form.email)
        posthog.capture("payment_redirect", {
          cart_id: cart.id,
          provider: paymentData.provider_id,
        })
        window.location.href = paymentData.redirect_url
        return
      }

      // Step 4: Complete order (sünkroonsed provideridele, nt manual)
      const completeRes = await fetch("/api/cart/complete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cart_id: cart.id }),
      })

      if (!completeRes.ok) {
        posthog.capture("checkout_failed", { step: "complete", cart_id: cart.id })
        setError(locale === "et" ? "Tellimuse vormistamine ebaõnnestus" : "Checkout failed")
        setSubmitting(false)
        return
      }

      const orderData = await completeRes.json()

      // Medusa returns type:"order" on success, type:"cart" on failure
      if (orderData.type === "cart" || (!orderData.order && !orderData.id)) {
        posthog.capture("checkout_failed", { step: "complete_type_cart", cart_id: cart.id })
        setError(locale === "et" ? "Tellimuse kinnitamine ebaõnnestus. Palun proovi uuesti." : "Order confirmation failed. Please try again.")
        setSubmitting(false)
        return
      }

      const orderObj = orderData.order || orderData
      const resolvedOrderId = orderObj?.id || null
      // Kuva kliendile sõbralik number (#23), mitte toores ULID (order_01M4R...).
      const orderNumber = orderObj?.display_id ? `#${orderObj.display_id}` : resolvedOrderId
      setOrderId(orderNumber)
      posthog.capture("order_completed", {
        order_id: resolvedOrderId,
        cart_id: cart.id,
        total: cart.total,
        currency: cart.currency_code,
        item_count: cart.items.length,
        email: form.email,
      })
      // GA4 purchase + Meta Purchase koos summaga (consent-gated, no-op ilma ID-ta). Sendid → /100.
      trackPurchase({
        transactionId: resolvedOrderId,
        value: cart.total / 100,
        currency: cart.currency_code,
        items: cart.items.map((i) => ({ id: i.variant_id || i.id, name: i.title, price: i.unit_price / 100, quantity: i.quantity })),
      })
      localStorage.removeItem("xlmarket_cart_id")
      setStep("done")
    } catch (err) {
      posthog.captureException(err)
      setError(locale === "et" ? "Tellimuse vormistamine ebaõnnestus. Palun proovi uuesti." : "Checkout failed. Please try again.")
    } finally {
      setSubmitting(false)
    }
  }

  // Loading state
  if (loading) {
    return (
      <div className="min-h-screen bg-white">
        <div className="max-w-[1360px] mx-auto px-4 sm:px-6 py-12">
          <h1 className="text-xl font-semibold text-[#1a1a2e] mb-6">{locale === "et" ? "Kassa" : "Checkout"}</h1>
          <div className="flex items-center justify-center py-20">
            <div className="w-8 h-8 border-2 border-[#E2E8F0] border-t-[#0ea5a0] rounded-full animate-spin" />
          </div>
        </div>
      </div>
    )
  }

  // Empty cart
  if (!cart || cart.items.length === 0) {
    return (
      <div className="min-h-screen bg-white">
        <div className="max-w-[1360px] mx-auto px-4 sm:px-6 py-12">
          <h1 className="text-xl font-semibold text-[#1a1a2e] mb-6">{locale === "et" ? "Kassa" : "Checkout"}</h1>
          <div className="flex flex-col items-center justify-center py-16 bg-white border border-[#E2E8F0] rounded-lg">
            <p className="text-[14px] text-[#64748B] mb-7">{locale === "et" ? "Sinu ostukorv on tühi." : "Your cart is empty."}</p>
            <Link
              href={`/${locale}`}
              className="inline-flex items-center bg-[#0ea5a0] text-white px-6 py-3 text-[15px] font-semibold rounded-lg hover:bg-[#0b7d79] transition-colors"
            >
              {locale === "et" ? "Sirvi tooteid" : "Browse Products"}
            </Link>
          </div>
        </div>
      </div>
    )
  }

  // Order completed
  if (step === "done") {
    return (
      <div className="min-h-screen bg-white">
        <div className="max-w-[720px] mx-auto px-4 sm:px-6 py-12">
          <div className="flex flex-col items-center justify-center py-16 bg-white border border-[#E2E8F0] rounded-lg">
            <div className="w-14 h-14 rounded-full bg-green-100 flex items-center justify-center mx-auto mb-5">
              <span className="text-[#059669] text-[28px]">&#10003;</span>
            </div>
            <h1 className="text-xl font-semibold text-[#1a1a2e] mb-4">{locale === "et" ? "Tellimus kinnitatud!" : "Order Confirmed!"}</h1>
            <p className="text-[14px] text-[#64748B] mb-2">
              {locale === "et" ? "Täname ostu eest. Saadame kinnituse aadressile" : "Thank you for your purchase. We will send a confirmation to"}{" "}
              <strong className="text-[#1a1a2e]">{form.email}</strong>.
            </p>
            {orderId && (
              <p className="text-[14px] text-[#64748B] mb-8">
                {locale === "et" ? "Tellimuse number:" : "Order number:"} <span className="font-medium text-[#1a1a2e]">{orderId}</span>
              </p>
            )}
            <Link
              href={`/${locale}`}
              className="inline-flex items-center bg-[#0ea5a0] text-white px-6 py-3 text-[15px] font-semibold rounded-lg hover:bg-[#0b7d79] transition-colors"
            >
              {locale === "et" ? "Tagasi avalehele" : "Back to Home"}
            </Link>
          </div>
        </div>
      </div>
    )
  }

  const items = cart.items

  return (
    <div className="min-h-screen bg-white">
      <div className="max-w-[1360px] mx-auto px-4 sm:px-6 py-8 sm:py-12">
        {/* Breadcrumb */}
        <nav className="text-[12px] text-[#64748B] mb-7 flex items-center" aria-label="Breadcrumb">
          <Link href={`/${locale}`} className="text-[#64748B] hover:text-[#0b7d79] transition-colors">{locale === "et" ? "Avaleht" : "Home"}</Link>
          <span className="mx-2 text-[#CBD5E1]">/</span>
          <Link href={`/${locale}/ostukorv`} className="text-[#64748B] hover:text-[#0b7d79] transition-colors">{locale === "et" ? "Ostukorv" : "Cart"}</Link>
          <span className="mx-2 text-[#CBD5E1]">/</span>
          <span className="text-[#1a1a2e] font-medium">{locale === "et" ? "Kassa" : "Checkout"}</span>
        </nav>

        <h1 className="text-[28px] font-bold text-[#1a1a2e] mb-6">{locale === "et" ? "Kassa" : "Checkout"}</h1>

        {error && (
          <div className="mb-5 px-4 py-3 bg-red-50 border border-red-200 rounded-lg text-[#DC2626] text-[13px]" role="alert" data-checkout-error="1">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit}>
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 lg:gap-8">
            {/* Left: Customer form */}
            <div className="lg:col-span-2 flex flex-col gap-5">
              {/* Personal info */}
              <div className="bg-white border border-[#E2E8F0] rounded-lg p-5">
                <h2 className="text-base font-semibold text-[#1a1a2e] mb-4">{locale === "et" ? "Kliendiandmed" : "Customer Details"}</h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="first_name" className={labelClass}>
                      {locale === "et" ? "Eesnimi *" : "First Name *"}
                    </label>
                    <input
                      id="first_name"
                      type="text"
                      required
                      value={form.first_name}
                      onChange={(e) => updateField("first_name", e.target.value)}
                      className={inputClass}
                    />
                  </div>
                  <div>
                    <label htmlFor="last_name" className={labelClass}>
                      {locale === "et" ? "Perekonnanimi *" : "Last Name *"}
                    </label>
                    <input
                      id="last_name"
                      type="text"
                      required
                      value={form.last_name}
                      onChange={(e) => updateField("last_name", e.target.value)}
                      className={inputClass}
                    />
                  </div>
                  <div>
                    <label htmlFor="email" className={labelClass}>
                      {locale === "et" ? "E-post *" : "Email *"}
                    </label>
                    <input
                      id="email"
                      type="email"
                      required
                      value={form.email}
                      onChange={(e) => updateField("email", e.target.value)}
                      className={inputClass}
                    />
                    {NEWSLETTER_ENABLED && (
                      <p className="mt-1 text-[11px] text-[#94A3B8] leading-snug">
                        {locale === "et"
                          ? "Kasutame aadressi tellimuse info ja ostukorvi meeldetuletuse saatmiseks."
                          : "We use your address to send order information and a cart reminder."}
                      </p>
                    )}
                  </div>
                  <div>
                    <label htmlFor="phone" className={labelClass}>
                      {locale === "et" ? "Telefon *" : "Phone *"}
                    </label>
                    <input
                      id="phone"
                      type="tel"
                      required
                      value={form.phone}
                      onChange={(e) => updateField("phone", e.target.value)}
                      className={inputClass}
                    />
                  </div>
                </div>
              </div>

              {/* D1: Ostan ettevõttena */}
              <div className="bg-white border border-[#E2E8F0] rounded-lg p-5">
                <label htmlFor="is_company" className="flex items-center gap-2.5 cursor-pointer select-none">
                  <input
                    id="is_company"
                    type="checkbox"
                    checked={form.is_company}
                    onChange={(e) => { setForm((prev) => ({ ...prev, is_company: e.target.checked })); setError(null) }}
                    className="h-4 w-4 rounded border-[#CBD5E1] text-[#0ea5a0] focus:ring-[#0ea5a0]/30"
                  />
                  <span className="text-base font-semibold text-[#1a1a2e]">{locale === "et" ? "Ostan ettevõttena" : "Buying as a company"}</span>
                </label>
                {form.is_company && (
                  <div className="mt-4 flex flex-col gap-4">
                    <div>
                      <label htmlFor="company_name" className={labelClass}>
                        {locale === "et" ? "Ettevõtte nimi *" : "Company name *"}
                      </label>
                      <input
                        id="company_name"
                        type="text"
                        readOnly={!nameEditable}
                        value={form.company_name}
                        onChange={(e) => updateField("company_name", e.target.value)}
                        data-b2b-name-locked={nameLocked ? "1" : "0"}
                        aria-readonly={!nameEditable}
                        className={
                          nameEditable
                            ? inputClass
                            : `${inputClass} cursor-not-allowed bg-[#F1F5F9] text-[#475569]`
                        }
                      />
                      <p className="mt-1 text-[11px] text-[#94A3B8]">
                        {nameLocked
                          ? b2bMessage(locale, isForeignForm ? "nameLockedVies" : "nameLockedReg")
                          : nameSourceDown
                            ? b2bMessage(locale, "nameManualDown")
                            : locale === "et"
                              ? "Nimi täidetakse automaatselt registrikoodi või KMKR-numbri järgi."
                              : "The name is filled in automatically from the registry code or VAT number."}
                      </p>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label htmlFor="company_reg" className={labelClass}>
                          {locale === "et" ? "Registrikood *" : "Registry code *"}
                        </label>
                        <input
                          id="company_reg"
                          type="text"
                          inputMode="numeric"
                          placeholder={locale === "et" ? "8 numbrit" : "8 digits"}
                          value={form.company_reg}
                          onChange={(e) => updateField("company_reg", e.target.value)}
                          className={inputClass}
                        />
                        {renderCheckFeedback("reg")}
                      </div>
                      <div>
                        <label htmlFor="company_vat" className={labelClass}>
                          {locale === "et" ? "KMKR number" : "VAT number"}
                        </label>
                        <input
                          id="company_vat"
                          type="text"
                          placeholder="EE123456789"
                          value={form.company_vat}
                          onChange={(e) => updateField("company_vat", e.target.value)}
                          className={inputClass}
                        />
                        <p className="mt-1 text-[11px] text-[#94A3B8]">
                          {locale === "et" ? "Valikuline — täida, kui ettevõte on KM-kohustuslane" : "Optional — fill in if the company is VAT-registered"}
                        </p>
                        {renderCheckFeedback("vat")}
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Address */}
              <div className="bg-white border border-[#E2E8F0] rounded-lg p-5">
                <h2 className="text-base font-semibold text-[#1a1a2e] mb-4">{locale === "et" ? "Tarneaadress" : "Shipping Address"}</h2>
                <div className="flex flex-col gap-4">
                  <div>
                    <label htmlFor="address_1" className={labelClass}>
                      {locale === "et" ? "Aadress *" : "Address *"}
                    </label>
                    <input
                      id="address_1"
                      type="text"
                      required
                      placeholder={locale === "et" ? "Tänav, hoone, korter" : "Street, building, apartment"}
                      value={form.address_1}
                      onChange={(e) => updateField("address_1", e.target.value)}
                      className={inputClass}
                    />
                  </div>
                  <div>
                    <label htmlFor="address_2" className={labelClass}>
                      {locale === "et" ? "Korter / korruse nr" : "Apartment / floor"}
                    </label>
                    <input
                      id="address_2"
                      type="text"
                      placeholder={locale === "et" ? "Valikuline" : "Optional"}
                      value={form.address_2}
                      onChange={(e) => updateField("address_2", e.target.value)}
                      className={inputClass}
                    />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div className="sm:col-span-2">
                      <label htmlFor="city" className={labelClass}>
                        {locale === "et" ? "Linn *" : "City *"}
                      </label>
                      <input
                        id="city"
                        type="text"
                        required
                        value={form.city}
                        onChange={(e) => updateField("city", e.target.value)}
                        className={inputClass}
                      />
                    </div>
                    <div>
                      <label htmlFor="postal_code" className={labelClass}>
                        {locale === "et" ? "Postiindeks *" : "Postal Code *"}
                      </label>
                      <input
                        id="postal_code"
                        type="text"
                        required
                        value={form.postal_code}
                        onChange={(e) => updateField("postal_code", e.target.value)}
                        className={inputClass}
                      />
                    </div>
                  </div>
                  <div>
                    <label htmlFor="country" className={labelClass}>
                      {locale === "et" ? "Riik" : "Country"}
                    </label>
                    <select
                      id="country"
                      value={form.country_code}
                      onChange={(e) => updateField("country_code", e.target.value)}
                      className={inputClass}
                    >
                      <option value="ee">{locale === "et" ? "Eesti" : "Estonia"}</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="delivery_note" className={labelClass}>
                      {locale === "et" ? "Märkus kullerile" : "Note for the courier"}
                    </label>
                    <textarea
                      id="delivery_note"
                      rows={2}
                      placeholder={locale === "et" ? "Valikuline — nt ukse kood, kuidas leida" : "Optional — e.g. door code, how to find"}
                      value={form.delivery_note}
                      onChange={(e) => updateField("delivery_note", e.target.value)}
                      className={inputClass}
                    />
                  </div>
                </div>
              </div>

              {/* Shipping */}
              <div className="bg-white border border-[#E2E8F0] rounded-lg p-5">
                <h2 className="text-base font-semibold text-[#1a1a2e] mb-4">{locale === "et" ? "Tarneviis" : "Shipping Method"}</h2>
                {mixedMessage && (
                  <div data-testid="mixed-shipping-note" className="mb-3 rounded-lg border border-[#FDE68A] bg-[#FFFBEB] px-3 py-2.5 text-[12px] text-[#92400E]">
                    {mixedMessage}
                  </div>
                )}
                {shipments && shipments.length > 1 && (
                  <div data-testid="shipments-breakdown" className="mb-3 flex flex-col gap-2">
                    {shipments.map((s, i) => (
                      <div
                        key={`${s.kind}-${i}`}
                        data-testid={`shipment-${s.kind}`}
                        className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2.5"
                      >
                        <div className="flex items-center justify-between">
                          <span className="text-[12px] font-semibold text-[#1a1a2e]">
                            {locale === "et"
                              ? `Saadetis ${i + 1}: ${s.label_et}`
                              : `Shipment ${i + 1}: ${s.kind === "own" ? "From our warehouse" : "Supplier direct (courier)"}`}
                          </span>
                          {typeof s.shipping_price_cents === "number" && (
                            <span
                              data-testid={`shipment-${s.kind}-price`}
                              className="text-[12px] font-bold text-[#1a1a2e]"
                            >
                              {s.shipping_price_cents === 0
                                ? locale === "et"
                                  ? "Tasuta"
                                  : "Free"
                                : formatPrice(s.shipping_price_cents, cart.currency_code, locale)}
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 text-[11px] text-[#64748B]">
                          {locale === "et"
                            ? `${s.units} ühik${s.units === 1 ? "" : "ut"} · ${s.line_count} rida`
                            : `${s.units} item${s.units === 1 ? "" : "s"} · ${s.line_count} line${s.line_count === 1 ? "" : "s"}`}
                        </div>
                        {s.placeholder && (
                          <div className="mt-1 text-[11px] text-[#92400E]">
                            {locale === "et"
                              ? "Oma lao tarnehind on esialgne — täpsustub kullerilahenduse liitumisel."
                              : "Own-warehouse shipping price is preliminary — finalized once courier integration is live."}
                          </div>
                        )}
                      </div>
                    ))}
                    <p className="text-[11px] text-[#64748B]">
                      {locale === "et"
                        ? "Lõplik makstav summa on näidatud tellimuse kokkuvõttes."
                        : "The final payable total is shown in the order summary."}
                    </p>
                  </div>
                )}
                {shippingOptions.length === 0 ? (
                  <p className="text-[12px] text-[#64748B]">{locale === "et" ? "Laen tarneviise..." : "Loading shipping options..."}</p>
                ) : (
                  <div className="flex flex-col gap-2">
                    {shippingOptions.map((opt) => (
                      <label
                        key={opt.id}
                        className={`flex items-center justify-between p-3 border rounded-lg cursor-pointer transition ${
                          selectedShipping === opt.id
                            ? "border-[#0ea5a0] bg-[#f0fdf9]"
                            : "border-[#E2E8F0] hover:border-[#0ea5a0]"
                        }`}
                      >
                        <div className="flex items-center gap-3">
                          <input
                            type="radio"
                            name="shipping"
                            value={opt.id}
                            checked={selectedShipping === opt.id}
                            onChange={() => setSelectedShipping(opt.id)}
                            className="accent-[#0ea5a0]"
                          />
                          <span className="text-[13px] font-medium text-[#1a1a2e]">{opt.name}</span>
                        </div>
                        {typeof opt.amount === "number" && (
                          <span className="text-[13px] font-bold text-[#1a1a2e]">
                            {opt.amount === 0 ? (locale === "et" ? "Tasuta" : "Free") : formatPrice(opt.amount, cart.currency_code, locale)}
                          </span>
                        )}
                      </label>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Right: Order summary */}
            <div className="lg:col-span-1">
              <div className="bg-white border border-[#E2E8F0] rounded-lg p-5 sticky top-20">
                <h2 className="text-base font-semibold text-[#1a1a2e] mb-4">{locale === "et" ? "Tellimuse kokkuvõte" : "Order Summary"}</h2>

                {/* Items */}
                <div className="flex flex-col gap-2.5 mb-4">
                  {items.map((item) => (
                    <div key={item.id} className="flex gap-3">
                      <div className="relative w-14 h-14 bg-[#F7F7F7] rounded-lg border border-[#E2E8F0] shrink-0 overflow-hidden">
                        {item.thumbnail ? (
                          <Image
                            src={item.thumbnail}
                            alt={item.product_title || item.title}
                            fill
                            className="object-contain p-1"
                            sizes="56px"
                          />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center text-[#CCCCCC] text-[11px]">
                            -
                          </div>
                        )}
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="text-[12px] font-medium text-[#1a1a2e] leading-[1.4] line-clamp-2">
                          {getProductTitle(item, locale) || item.product_title || item.title}
                        </p>
                        <p className="text-[12px] text-[#64748B]">
                          {item.quantity} {locale === "et" ? "tk" : "pcs"} &times; {formatPrice(item.unit_price, cart.currency_code, locale)}
                        </p>
                      </div>
                      <p className="text-[13px] font-bold text-[#1a1a2e] shrink-0">
                        {formatPrice(item.total, cart.currency_code, locale)}
                      </p>
                    </div>
                  ))}
                </div>

                {/* Totals */}
                <div className="border-t border-[#E2E8F0] pt-3 flex flex-col gap-2">
                  <div className="flex justify-between text-[13px]">
                    <span className="text-[#64748B]">{locale === "et" ? "Vahesumma" : "Subtotal"}</span>
                    <span className="text-[#1a1a2e]">{formatPrice(cart.subtotal, cart.currency_code, locale)}</span>
                  </div>
                  {cart.shipping_total > 0 && (
                    <div className="flex justify-between text-[13px]">
                      <span className="text-[#64748B]">{locale === "et" ? "Tarne" : "Shipping"}</span>
                      <span className="text-[#1a1a2e]">{formatPrice(cart.shipping_total, cart.currency_code, locale)}</span>
                    </div>
                  )}
                  {cart.tax_total > 0 && (
                    <div className="flex justify-between text-[13px]">
                      <span className="text-[#64748B]">{locale === "et" ? "Käibemaks" : "VAT"}</span>
                      <span className="text-[#1a1a2e]">{formatPrice(cart.tax_total, cart.currency_code, locale)}</span>
                    </div>
                  )}
                </div>

                <div className="border-t border-[#E2E8F0] mt-4 pt-4">
                  <div className="flex items-center justify-between">
                    <span className="text-[15px] font-semibold text-[#1a1a2e]">{locale === "et" ? "Kokku" : "Total"}</span>
                    <span className="text-xl font-bold text-[#0b7d79]">
                      {formatPrice(cart.total, cart.currency_code, locale)}
                    </span>
                  </div>
                </div>

                {/* Ostja soft opt-in (ESS §103¹ õigustatud huvi): ostu järel saadame sarnaste
                    toodete pakkumisi, KUI ostja EI märgi opt-out-kasti. Kuvatakse AINULT kui
                    kogumis-lipp sees. Nõusolekut salvestab order-placed (purchase), mitte siin. */}
                {NEWSLETTER_ENABLED && (
                  <div className="mt-5">
                    <p className="text-[13px] text-[#475569] leading-snug">
                      {locale === "et"
                        ? "Saadame sulle aeg-ajalt pakkumisi sarnaste toodete kohta. Saad igal ajal tasuta loobuda."
                        : "We'll occasionally send you offers about similar products. You can unsubscribe at any time, free of charge."}
                      {" "}
                      <Link
                        href={`/${locale}/privaatsus`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="underline text-[#0ea5a0] hover:text-[#0c8a86]"
                      >
                        {locale === "et" ? "Loe lähemalt" : "Read more"}
                      </Link>
                    </p>
                    <label htmlFor="marketing_opt_out" className="flex items-start gap-2.5 mt-2.5 cursor-pointer select-none">
                      <input
                        id="marketing_opt_out"
                        type="checkbox"
                        checked={form.marketing_opt_out}
                        onChange={(e) => setForm((prev) => ({ ...prev, marketing_opt_out: e.target.checked }))}
                        className="h-4 w-4 mt-0.5 rounded border-[#CBD5E1] text-[#0ea5a0] focus:ring-[#0ea5a0]/30 shrink-0"
                      />
                      <span className="text-[13px] text-[#475569] leading-snug">
                        {locale === "et"
                          ? "Ei soovi pakkumisi saada"
                          : "I don't want to receive offers"}
                      </span>
                    </label>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={submitting || !selectedShipping}
                  className="w-full mt-5 py-3.5 bg-[#0ea5a0] text-white text-[15px] font-semibold rounded-lg hover:bg-[#0b7d79] disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                  style={{ boxShadow: "0 4px 16px rgba(255,106,0,0.25)" }}
                >
                  {submitting ? (locale === "et" ? "Töötlen..." : "Processing...") : (locale === "et" ? "Kinnita ja maksa" : "Confirm and pay")}
                </button>

                {/* Tingimuste-nõustumine = kaudne (nupu-all tekst, Tarmo otsus 28.12) — EI eraldi kasti. */}
                <p className="text-[12px] text-[#64748B] text-center mt-2.5 leading-snug">
                  {locale === "et" ? "Kinnitades nõustud " : "By confirming, you agree to our "}
                  <Link href={`/${locale}/tingimused`} target="_blank" rel="noopener noreferrer" className="underline text-[#0ea5a0] hover:text-[#0c8a86]">
                    {locale === "et" ? "müügitingimuste" : "Terms of Sale"}
                  </Link>
                  {locale === "et" ? " ja " : " and "}
                  <Link href={`/${locale}/privaatsus`} target="_blank" rel="noopener noreferrer" className="underline text-[#0ea5a0] hover:text-[#0c8a86]">
                    {locale === "et" ? "privaatsuspoliitikaga" : "Privacy Policy"}
                  </Link>
                  {locale === "et" ? "." : "."}
                </p>
                <p className="text-[12px] text-[#64748B] text-center mt-1.5">
                  {locale === "et" ? "Turvaline makse pangalingi või kaardiga (Montonio)" : "Secure payment by bank link or card (Montonio)"}
                </p>
              </div>
            </div>
          </div>
        </form>
      </div>
    </div>
  )
}
