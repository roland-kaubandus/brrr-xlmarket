import { test, expect } from "@playwright/test"

// Kassa OSTJA-PEHME-OPT-IN render-test (Pakett 2 osa A, ESS §103¹, 2026-12-08).
// Vana opt-in-linnuke (#marketing_consent) ASENDATUD opt-out-mudeliga (parandus #4):
// ostu järel saadame pakkumisi, KUI ostja EI märgi "ei soovi pakkumisi" kasti.
// Loob ostukorvi + rea storefronti AVALIKU API kaudu, seemnedab localStorage'i, siis /tellimus lehel:
//   • soft opt-in tekst ("Saadame sulle aeg-ajalt pakkumisi…" / "We'll occasionally send…") nähtav
//   • #marketing_opt_out linnuke nähtav + VAIKIMISI MÄRKIMATA (vaikimisi = SAAB pakkumisi)
//   • "Loe lähemalt" / "Read more" link soft opt-in tekstis → /{locale}/privaatsus
//   • e-posti all korvi-meeldetuletuse märkus nähtav
const BASE = process.env.BASE || "https://staging.xlmarket.ee"
const VARIANT = process.env.VARIANT_ID || "variant_01KNXX6161XA2S6GQT0TDEYB6T"

async function seedCart(request: any): Promise<string> {
  const c = await request.post(`${BASE}/api/cart`)
  expect(c.ok(), "cart-loomine").toBeTruthy()
  const cartId = (await c.json()).cart.id as string
  const a = await request.post(`${BASE}/api/cart/items`, {
    headers: { "Content-Type": "application/json" },
    data: { cart_id: cartId, variant_id: VARIANT, quantity: 1 },
  })
  expect(a.ok(), "rea lisamine").toBeTruthy()
  return cartId
}

const CASES = [
  { locale: "et", soft: "Saadame sulle aeg-ajalt pakkumisi", link: "Loe lähemalt", cart: "Kasutame aadressi tellimuse info" },
  { locale: "en", soft: "We'll occasionally send you offers", link: "Read more", cart: "We use your address to send order information" },
] as const

for (const { locale, soft, link, cart } of CASES) {
  test(`kassa ostu-pehme-opt-in renderdub (${locale})`, async ({ page, request }) => {
    const cartId = await seedCart(request)
    await page.addInitScript((id) => {
      try { localStorage.setItem("xlmarket_cart_id", id as string) } catch {}
    }, cartId)
    await page.goto(`${BASE}/${locale}/tellimus`, { waitUntil: "networkidle" })

    // soft opt-in tekst — skoobib kogu järgneva ploki
    const softPara = page.locator("p", { hasText: soft })
    await expect(softPara, "soft opt-in tekst nähtav").toBeVisible({ timeout: 15000 })

    // opt-out linnuke — VAIKIMISI MÄRKIMATA (vaikimisi saab pakkumisi; märkimine = keeldumine)
    const cb = page.locator("#marketing_opt_out")
    await expect(cb, "opt-out linnuke nähtav").toBeVisible()
    await expect(cb, "vaikimisi MÄRKIMATA (vaikimisi = saab pakkumisi)").not.toBeChecked()

    // "Loe lähemalt"/"Read more" link soft opt-in tekstis → privaatsus
    const readMore = softPara.getByRole("link", { name: link })
    await expect(readMore, `"${link}" link nähtav`).toBeVisible()
    await expect(readMore).toHaveAttribute("href", `/${locale}/privaatsus`)

    // korvi-meeldetuletuse märkus e-posti all
    await expect(page.locator("p", { hasText: cart }), "korvi-märkus nähtav").toBeVisible()
  })
}
