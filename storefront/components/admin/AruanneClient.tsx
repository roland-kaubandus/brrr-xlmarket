"use client"

/**
 * AruanneClient — kuu aruande vaade (TASK 3). Kuu-valija + 5 sektsiooni + KONTROLL + eksport.
 * Summad tulevad sentides → formatPrice (locale et). Dispositsioonid/põhjused eestikeelsed.
 */
import { useRouter } from "next/navigation"
import { formatPrice } from "@/lib/medusa"
import { FailedRefundRow } from "@/components/admin/FailedRefundResolve"
import { adminDateTimeFull, adminPctValue } from "@/lib/admin-format"

export interface MonthlyReport {
  period: { from: string; to: string }
  currency: string
  generatedAt: string
  sales: {
    orders: number
    itemsGross: number
    shippingGross: number
    grandTotal: number
    net: number
    vat: number
    vatRate: number
    goodsNet: number
    cogs: number
    cogsOwnActual: number
    cogsOwnUnits: number
    costRows: number
    costSource: { feed: number; invoice: number; estimated: number }
    marginEur: number
    marginPct: number
  }
  inventory: { valueNet: number; units: number; skus: number; asOf: "current" }
  returns: {
    count: number
    valueGross: number
    pctOfSales: number
    reasons: { code: string; count: number }[]
    creditNotes: number
    refunded: number
    refundPending: number
    refundFailed: number
    refundFailedList: { id: string; displayId: number | null; amountCents: number; createdAt: string }[]
  }
  dispositions: { rows: { code: string; returns: number; tk: number; costNet: number }[] }
  outlet: { placements: number; originalCost: number; resaleRevenue: number | null; resaleCount: number; resaleCogs: number }
  net: {
    goodsNet: number
    creditNet: number
    netSales: number
    cogs: number
    returnedGoodsCost: number
    netCogs: number
    writeOff: number
    returnShipping: number
    shippingRevenueNet: number
    supplierShippingCost: number
    supplierShippingEstimated: number
    total: number
    salesMargin: number
    refunded: number
  }
  control: { ok: boolean; status: "green" | "yellow" | "red"; problems: string[]; warnings: string[] }
}

const DISP_ET: Record<string, string> = {
  restock: "Müüki tagasi",
  outlet: "Outlet",
  remont: "Remont",
  praak: "Praak (mahakanne)",
  tarnijale: "Tarnijale",
  "määramata": "Määramata",
}
const REASON_ET: Record<string, string> = {
  taganemine: "Taganemine (14p)",
  defekt: "Defekt",
  transpordikahjustus: "Transpordikahjustus",
  vale_toode: "Vale toode",
  ei_sobinud: "Ei sobinud",
  muu: "Muu",
  puudub: "Põhjus puudub",
}
const ET_MONTHS = [
  "jaanuar", "veebruar", "märts", "aprill", "mai", "juuni",
  "juuli", "august", "september", "oktoober", "november", "detsember",
]

function eur(cents: number, currency: string): string {
  return formatPrice(cents, (currency || "EUR").toUpperCase(), "et")
}
function monthTitle(month: string): string {
  const [y, m] = month.split("-").map(Number)
  return m >= 1 && m <= 12 ? `${ET_MONTHS[m - 1]} ${y}` : month
}

function Row({ label, value, strong, muted }: { label: string; value: string; strong?: boolean; muted?: boolean }) {
  return (
    <div className={`flex justify-between gap-4 py-1.5 border-b border-slate-100 last:border-0 ${muted ? "text-slate-500" : ""}`}>
      <span className={strong ? "font-semibold" : ""}>{label}</span>
      <span className={`tabular-nums ${strong ? "font-semibold" : ""}`}>{value}</span>
    </div>
  )
}

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-lg border border-slate-200 bg-white p-5">
      <h2 className="text-sm font-bold uppercase tracking-wide text-slate-500 mb-3">{title}</h2>
      <div className="text-sm text-slate-800">{children}</div>
    </section>
  )
}

export default function AruanneClient({
  month,
  report,
  loadError,
}: {
  month: string
  report: MonthlyReport | null
  loadError: string | null
}) {
  const router = useRouter()
  const C = report?.currency || "EUR"

  return (
    <div className="p-2">
      <div className="flex flex-wrap items-center justify-between gap-4 mb-5">
        <div>
          <h1 className="text-xl font-bold">Kuu aruanne</h1>
          <p className="text-sm text-slate-500">{monthTitle(month)} · müük, tagastused, kauba saatus, outlet, neto</p>
        </div>
        <div className="flex items-center gap-2">
          <label className="text-sm text-slate-600">Kuu:</label>
          <input
            type="month"
            defaultValue={month}
            onChange={(e) => {
              if (e.target.value) router.push(`/xl-admin/aruanne?month=${e.target.value}`)
            }}
            className="rounded border border-slate-300 px-2 py-1 text-sm"
          />
          <a
            href={`/xl-admin/aruanne/export?month=${month}&format=xlsx`}
            className="rounded bg-[#0b7d79] px-3 py-1.5 text-sm font-semibold text-white hover:bg-[#095f5c]"
          >
            Excel
          </a>
          <a
            href={`/xl-admin/aruanne/export?month=${month}&format=csv`}
            className="rounded border border-slate-300 px-3 py-1.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
          >
            CSV
          </a>
          <a
            href={`/xl-admin/aruanne/export?month=${month}&format=accountant`}
            className="rounded bg-slate-800 px-3 py-1.5 text-sm font-semibold text-white hover:bg-slate-900"
            title="Müügiraamat + osturaamat + KM-kokkuvõte + tagastused (Excel) + kõik arve- ja kreeditarve-PDF-id (ZIP)"
          >
            Raamatupidajale
          </a>
        </div>
      </div>

      {loadError ? (
        <div className="rounded border border-red-300 bg-red-50 p-4 text-red-800 text-sm">
          Aruande laadimine ebaõnnestus: {loadError}
        </div>
      ) : !report ? (
        <div className="rounded border border-slate-200 bg-white p-6 text-slate-500 text-sm">Andmed puuduvad.</div>
      ) : (
        <>
          {/* KONTROLL-värav — 3-astmeline: roheline · kollane (info) · punane (päris probleem) */}
          {report.control.status === "green" && (
            <div className="mb-5 rounded border border-emerald-300 bg-emerald-50 px-4 py-2 text-sm text-emerald-800">
              ✓ KONTROLL roheline — summad klapivad, ostuhinna katvus olemas.
            </div>
          )}
          {report.control.problems.length > 0 && (
            <div className="mb-3 rounded border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-800">
              <div className="font-semibold mb-1">🔴 KONTROLL — {report.control.problems.length} probleemi:</div>
              <ul className="list-disc pl-5 space-y-0.5">
                {report.control.problems.map((i, n) => (
                  <li key={n}>{i}</li>
                ))}
              </ul>
            </div>
          )}
          {report.control.warnings.length > 0 && (
            <div className="mb-3 rounded border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-800">
              <div className="font-semibold mb-1">🟡 Hoiatused ({report.control.warnings.length}, info):</div>
              <ul className="list-disc pl-5 space-y-0.5">
                {report.control.warnings.map((i, n) => (
                  <li key={n}>{i}</li>
                ))}
              </ul>
            </div>
          )}

          {/* Ebaõnnestunud tagastusmaksed — "Lahenda" (käsitsi pangaülekanne) */}
          {report.returns.refundFailedList.length > 0 && (
            <div className="mb-5 rounded border border-red-200 bg-red-50/40 px-4 py-3">
              <div className="text-sm font-semibold text-red-800 mb-2">
                Ebaõnnestunud tagastusmaksed — lahenda käsitsi:
              </div>
              <div className="space-y-2">
                {report.returns.refundFailedList.map((rf) => (
                  <FailedRefundRow key={rf.id} refund={rf} currency={C} onResolved={() => router.refresh()} />
                ))}
              </div>
            </div>
          )}

          <div className="grid gap-5 md:grid-cols-2">
            {/* MÜÜK */}
            <Card title="Müük">
              <Row label="Tellimusi" value={String(report.sales.orders)} />
              <Row label="Kaubad (KM-ga)" value={eur(report.sales.itemsGross, C)} />
              <Row label="Tarne (KM-ga)" value={eur(report.sales.shippingGross, C)} />
              <Row label="Kokku (KM-ga)" value={eur(report.sales.grandTotal, C)} strong />
              <Row label="KM-ta (neto)" value={eur(report.sales.net, C)} muted />
              <Row label={`KM (${report.sales.vatRate}%)`} value={eur(report.sales.vat, C)} muted />
              <Row label="Ostuhind (neto)" value={eur(report.sales.cogs, C)} />
              {report.sales.cogsOwnUnits > 0 && (
                <Row
                  label={`↳ sh oma laost (${report.sales.cogsOwnUnits} tk, tegelik keskm.)`}
                  value={eur(report.sales.cogsOwnActual, C)}
                  muted
                />
              )}
              <Row label="Marginaal €" value={eur(report.sales.marginEur, C)} strong />
              <Row label="Marginaal %" value={adminPctValue(report.sales.marginPct)} strong />
              <p className="mt-2 text-xs text-slate-400">
                Kuluread — ⤓ feed {report.sales.costSource.feed} · ✓ arve {report.sales.costSource.invoice} · ≈ hinnang{" "}
                {report.sales.costSource.estimated}
              </p>
            </Card>

            {/* TAGASTUSED */}
            <Card title="Tagastused">
              <Row label="Tagastusi" value={String(report.returns.count)} />
              <Row label="Väärtus (KM-ga)" value={eur(report.returns.valueGross, C)} />
              <Row label="% müügist" value={adminPctValue(report.returns.pctOfSales)} muted />
              <Row label="Kreeditarveid" value={String(report.returns.creditNotes)} />
              <Row label="Raha tagastatud" value={eur(report.returns.refunded, C)} strong />
              {report.returns.refundPending > 0 && (
                <Row label="Raha ootel" value={eur(report.returns.refundPending, C)} muted />
              )}
              {report.returns.refundFailed > 0 && (
                <Row label="⚠ Raha ebaõnnestunud" value={eur(report.returns.refundFailed, C)} />
              )}
              <div className="mt-3">
                <div className="text-xs font-semibold uppercase text-slate-400 mb-1">Põhjused</div>
                {report.returns.reasons
                  .filter((r) => r.count > 0)
                  .map((r) => (
                    <Row key={r.code} label={REASON_ET[r.code] || r.code} value={`${r.count} tk`} muted />
                  ))}
                {report.returns.reasons.every((r) => r.count === 0) && (
                  <p className="text-xs text-slate-400">Tagastuse põhjuseid pole.</p>
                )}
              </div>
            </Card>

            {/* KAUBA SAATUS */}
            <Card title="Kauba saatus (tagastatud kauba dispositsioon)">
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="text-left text-slate-500">
                    <tr>
                      <th className="py-1 font-semibold">Saatus</th>
                      <th className="py-1 font-semibold text-right">Tagastusi</th>
                      <th className="py-1 font-semibold text-right">Tk</th>
                      <th className="py-1 font-semibold text-right">Ostuhind</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.dispositions.rows.map((d) => (
                      <tr key={d.code} className="border-t border-slate-100">
                        <td className="py-1.5">{DISP_ET[d.code] || d.code}</td>
                        <td className="py-1.5 text-right tabular-nums">{d.returns}</td>
                        <td className="py-1.5 text-right tabular-nums">{d.tk}</td>
                        <td className="py-1.5 text-right tabular-nums">{eur(d.costNet, C)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="mt-2 text-xs text-slate-400">
                Dispositsioon = tagastatud kauba saatus (müüki tagasi / Outlet / remont / praak = mahakanne / tarnijale).
                Ostuhind = cost_net (tellimuse-hetke).
              </p>
            </Card>

            {/* OUTLET */}
            <Card title="Outlet">
              <Row label="Outletisse paigutatud" value={`${report.outlet.placements} tk`} />
              <Row label="Algne ostuhind (neto)" value={eur(report.outlet.originalCost, C)} />
              <Row
                label="Edasimüügi tulu"
                value={report.outlet.resaleRevenue == null ? "—" : eur(report.outlet.resaleRevenue, C)}
              />
              {report.outlet.resaleRevenue != null && (
                <>
                  <Row label="Müüdud Outlet-ühikuid" value={`${report.outlet.resaleCount} tk`} muted />
                  <Row label="Müüdud ühikute ostuhind (neto)" value={eur(report.outlet.resaleCogs, C)} muted />
                </>
              )}
              {report.outlet.resaleRevenue == null && (
                <p className="mt-2 text-xs text-amber-600">
                  Piirang: Outlet-tabel puudub veel andmebaasis (migration 033) — edasimüügi tulu ei ole veel jälgitav.
                  Näitab ausalt ainult paigutused + algse ostuhinna.
                </p>
              )}
            </Card>

            {/* LAO JÄÄKVÄÄRTUS (2e) — bilansi-rida, hetkeseis, EI ole neto-tulemuses */}
            <Card title="Lao jääkväärtus">
              <Row label="Väärtus (soetushind, KM-ta)" value={eur(report.inventory.valueNet, C)} strong />
              <Row label="Ühikuid laos" value={`${report.inventory.units} tk`} muted />
              <Row label="SKU-sid (kogus > 0)" value={String(report.inventory.skus)} muted />
              <p className="mt-2 text-xs text-slate-400">
                Oma lao varu väärtus kaalutud keskmises soetushinnas. Hetkeseis (mitte kuu-lõpu hetktõmmis) —
                bilansi-rida, ei lähe neto-tulemusse.
              </p>
            </Card>

            {/* NETO — valem lahti (Tarmo 2026-12-27) */}
            <Card title="Neto">
              <div className="text-xs font-semibold uppercase text-slate-400 mb-1">Neto müük</div>
              <Row label="Kaupade neto müük" value={eur(report.net.goodsNet, C)} />
              <Row label="− Kreeditarved (KM-ta)" value={eur(report.net.creditNet, C)} muted />
              <Row label="= Neto müük" value={eur(report.net.netSales, C)} strong />

              <div className="mt-3 text-xs font-semibold uppercase text-slate-400 mb-1">Neto ostuhind</div>
              <Row label="Ostuhind (COGS)" value={eur(report.net.cogs, C)} />
              <Row label="− Tagasitulnud kauba ostuhind" value={eur(report.net.returnedGoodsCost, C)} muted />
              <Row label="= Neto ostuhind" value={eur(report.net.netCogs, C)} strong />

              <div className="mt-3 flex justify-between gap-4 py-1.5 border-b border-slate-100">
                <span>Neto müük − neto ostuhind</span>
                <span className="tabular-nums">{eur(report.net.netSales - report.net.netCogs, C)}</span>
              </div>
              <Row label="− Praak (mahakanne)" value={eur(report.net.writeOff, C)} muted />
              {report.net.returnShipping > 0 && (
                <Row label="− Tagastuse tarnekulu" value={eur(report.net.returnShipping, C)} muted />
              )}
              <Row label="+ Kliendi tarnetasu (tulu, KM-ta)" value={eur(report.net.shippingRevenueNet, C)} />
              <Row
                label={
                  report.net.supplierShippingEstimated > 0
                    ? report.net.supplierShippingEstimated === report.net.supplierShippingCost
                      ? "− Tarnija tarnekulu (≈ hinnang)"
                      : "− Tarnija tarnekulu (osalt ≈ hinnang)"
                    : "− Tarnija tarnekulu (✓ arve)"
                }
                value={eur(report.net.supplierShippingCost, C)}
                muted
              />
              <div className="mt-2 flex justify-between gap-4 border-t-2 border-slate-300 pt-2 text-base font-bold">
                <span>= NETO</span>
                <span className="tabular-nums">{eur(report.net.total, C)}</span>
              </div>
              <p className="mt-3 text-xs text-slate-400 leading-relaxed">
                Valem: <strong>neto müük − neto ostuhind − praak − tagastuse tarnekulu + kliendi tarnetasu −
                tarnija tarnekulu</strong>. Tagastatud raha ei ole täis-kahjum — kaup tuleb tagasi (müüki tagasi /
                Outlet / remont) ja selle ostuhind lahutatakse COGS-ist. Ainult praak (mahakanne) on tegelik
                kaubakahju.
                {report.net.returnShipping === 0 && " Tagastuse tarnekulu pole veel jälgitav (0)."}
                {report.net.supplierShippingEstimated > 0 &&
                  " Tarnija tarnekulu sisaldab hinnangut (≈) arveta tellimustele — päris arve saabudes asendub tegelikuga (✓)."}
              </p>
            </Card>
          </div>

          <p className="mt-5 text-xs text-slate-400">
            Koostatud {adminDateTimeFull(report.generatedAt)} · vana-tellimuste ostuhind võib olla ≈
            hinnanguline (vt kuluridade jaotus).
          </p>
        </>
      )}
    </div>
  )
}
