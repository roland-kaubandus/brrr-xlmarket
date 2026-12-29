import { redirect } from "next/navigation"

// D3 (Tarmo 2026-12-29): hoolduskavad / pikendatud garantii / 48h remont on lubadustena
// kõrvaldatud. Leht on peidetud — suuname avalehele, kuni (kui üldse) päris
// teenus olemas on. Vana sisu git-ajaloos.
export default async function HooldusPage({ params }: { params: Promise<{ locale: string }> }) {
  const locale = (await params).locale
  redirect(`/${locale}`)
}
