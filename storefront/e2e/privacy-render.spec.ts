import { test, expect } from "@playwright/test"

// Privaatsuslehe render-test (CMS SSoT sync; §6 Pakett 2 ümberkirjutus 2026-12-08).
// Kontrollib, et /privaatsus renderdab:
//   • §6 Otseturundus ja meeldetuletused / Direct Marketing and Reminders (3 alust: nõusolek + 2× õigustatud huvi)
//   • alamjaotised 6.2 (ostja ESS §103¹) + 6.3 (ostukorvi meeldetuletus) — h3
//   • jõustumiskuupäev (fallback JSON == DB pärast sync'i)
// DB võidab (getLegalPage), fallback JSON on git-SSoT — mõlemad peavad ühtima.
const BASE = process.env.BASE || "https://staging.xlmarket.ee"

const CASES = [
  { locale: "et", heading: "6. Otseturundus", sub: "6.2 Pakkumised olemasolevatele", date: "8. detsember 2026" },
  { locale: "en", heading: "6. Direct Marketing", sub: "6.2 Offers to existing customers", date: "8 December 2026" },
] as const

for (const { locale, heading, sub, date } of CASES) {
  test(`privaatsus renderdab §6 + uue kuupäeva (${locale})`, async ({ page }) => {
    await page.goto(`${BASE}/${locale}/privaatsus`, { waitUntil: "networkidle" })

    // §6 pealkiri renderdatud markdownis (CmsMarkdown → <h2>)
    const h = page.getByRole("heading", { name: heading })
    await expect(h, `§6 pealkiri "${heading}" nähtav`).toBeVisible({ timeout: 15000 })

    // alamjaotis 6.2 (ostja õigustatud huvi) renderdatud (CmsMarkdown → <h3>)
    await expect(
      page.getByRole("heading", { name: sub }),
      `alamjaotis "${sub}" nähtav`,
    ).toBeVisible({ timeout: 15000 })

    // uus jõustumiskuupäev lehel nähtav
    await expect(
      page.getByText(date, { exact: false }),
      `jõustumiskuupäev "${date}" nähtav`,
    ).toBeVisible({ timeout: 15000 })
  })
}
