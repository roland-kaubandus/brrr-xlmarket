import { test, expect } from "@playwright/test"

// Uudiskirja-RIBA render-test (2026-12-08: single opt-in; vorm liigutatud jaluse-veerust
// täislaiuses RIBASSE jaluse kohal — NewsletterBand). Kontrollib avalehel:
//   • e-posti input + "Telli"/"Subscribe" nupp nähtav ribas (lipp NEXT_PUBLIC_NEWSLETTER_ENABLED sees)
//   • honeypot-väli OLEMAS DOM-is aga PEIDETUD (ei nähta inimesele)
//   • "Peagi saadaval"/"Coming soon" platshoider KADUNUD
// NB: lipp küpsetatakse build-ajal (NEXT_PUBLIC_*). Test eeldab, et bundle on ehitatud lipuga sees.
const BASE = process.env.BASE || "https://staging.xlmarket.ee"

for (const [locale, submit, bandLabel] of [
  ["et", "Telli", "Uudiskirjaga liitumine"],
  ["en", "Subscribe", "Newsletter signup"],
] as const) {
  test(`uudiskirja-riba renderdub (${locale})`, async ({ page }) => {
    await page.goto(`${BASE}/${locale}`, { waitUntil: "networkidle" })

    const band = page.locator(`section[aria-label="${bandLabel}"]`)
    await expect(band, "uudiskirja-riba nähtav").toBeVisible({ timeout: 15000 })

    const emailInput = band.locator('input[type="email"]')
    await expect(emailInput, "e-posti input nähtav ribas").toBeVisible()

    const btn = band.getByRole("button", { name: submit })
    await expect(btn, `"${submit}" nupp nähtav`).toBeVisible()

    // Honeypot: DOM-is olemas, aga EKRAANILT VÄLJAS (off-screen left:-9999px) — klassikaline
    // honeypot-muster (TEADLIKULT mitte display:none, sest osa botte jätab display:none väljad
    // vahele). NB: Playwright loeb off-screen 1×1 elementi "visible"-ks (tal on bounding box),
    // seega kontrollime asukohta: kast peab olema vaateaknast vasakul väljas (x+width ≤ 0).
    const hp = band.locator('input[name="website"]')
    await expect(hp, "honeypot DOM-is olemas").toHaveCount(1)
    await expect(hp, "honeypot tabindex -1 (klaviatuurile kättesaamatu)").toHaveAttribute("tabindex", "-1")
    const box = await hp.boundingBox()
    expect(box, "honeypot bounding box olemas").not.toBeNull()
    expect(box!.x + box!.width, "honeypot vaateaknast vasakul väljas").toBeLessThanOrEqual(0)

    // Platshoider kadunud.
    await expect(
      band.getByText(locale === "et" ? "Peagi saadaval." : "Coming soon.", { exact: false })
    ).toHaveCount(0)
  })
}
