"use client"

/**
 * TootedClient — toote-otsing SKU/EAN/nime järgi + tarnija/hinna/marginaali vaade (B.4).
 * Mobiil-sõbralik (kaardid kitsal, tabel laial). Kõik eesti keeles.
 * Andmed: /api/admin/xl-product-lookup (proxy → backend → teenuskonto). Ainult lugemine.
 */

import { useState } from "react"
import { getProductTitle } from "@/lib/meilisearch"
import type { Locale } from "@/lib/i18n"

interface LookupProduct {
  id: string
  title: string
  title_et: string | null
  title_en_clean: string | null
  handle: string
  thumbnail: string | null
  supplier: { slug: string | null; name: string | null }
  supplier_sku: string | null
  supplier_url: string | null
  ean: string | null
  sell_gross: number | null
  cost_net: number | null
  margin: number | null
  margin_source: "stored" | "derived" | "ambiguous" | "unknown"
  in_stock: boolean | null
}

const SOURCE_LABEL: Record<string, string> = {
  stored: "salvestatud",
  derived: "arvutatud",
  ambiguous: "täpsustamata",
  unknown: "—",
}
const SOURCE_CLASS: Record<string, string> = {
  stored: "bg-emerald-100 text-emerald-800",
  derived: "bg-sky-100 text-sky-800",
  ambiguous: "bg-amber-100 text-amber-800",
  unknown: "bg-slate-100 text-slate-500",
}

function eur(n: number | null): string {
  if (n == null) return "—"
  return n.toLocaleString("et-EE", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " €"
}
function pct(n: number | null): string {
  if (n == null) return "—"
  return (n * 100).toLocaleString("et-EE", { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + " %"
}

function CopyButton({ value }: { value: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value)
          setCopied(true)
          setTimeout(() => setCopied(false), 1200)
        } catch {
          /* clipboard blokeeritud → ignoreeri */
        }
      }}
      className="ml-1 inline-flex items-center rounded border border-slate-300 bg-white px-1.5 py-0.5 text-xs text-slate-600 hover:bg-slate-50"
      title="Kopeeri SKU"
    >
      {copied ? "✓ kopeeritud" : "kopeeri"}
    </button>
  )
}

function MarginBadge({ source }: { source: string }) {
  return (
    <span className={`ml-1 inline-block rounded-full px-1.5 py-0.5 text-[10px] ${SOURCE_CLASS[source] || SOURCE_CLASS.unknown}`}>
      {SOURCE_LABEL[source] || "—"}
    </span>
  )
}

function etName(p: LookupProduct, locale: Locale): string {
  return getProductTitle(
    { title_et: p.title_et ?? undefined, title_en_clean: p.title_en_clean ?? undefined, title: p.title },
    locale,
  )
}

export default function TootedClient({ locale }: { locale: Locale }) {
  const [q, setQ] = useState("")
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [results, setResults] = useState<LookupProduct[] | null>(null)

  async function search(e: React.FormEvent) {
    e.preventDefault()
    const query = q.trim()
    if (query.length < 2) {
      setErr("Sisesta vähemalt 2 märki (SKU, EAN või nimi).")
      return
    }
    setBusy(true)
    setErr(null)
    try {
      const r = await fetch(`/api/admin/xl-product-lookup?q=${encodeURIComponent(query)}&limit=30`, {
        cache: "no-store",
      })
      const d = await r.json()
      if (!r.ok || !d.ok) {
        setErr(d.error || "Otsing ebaõnnestus")
        setResults(null)
      } else {
        setResults(d.products || [])
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Otsing ebaõnnestus")
      setResults(null)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div>
      <form onSubmit={search} className="mb-5 flex flex-wrap gap-2">
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="SKU, EAN või tootenimi…"
          className="min-w-[240px] flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-400 focus:outline-none"
        />
        <button
          type="submit"
          disabled={busy}
          className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
        >
          {busy ? "Otsin…" : "Otsi"}
        </button>
      </form>

      {err ? (
        <div className="mb-4 rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-800">{err}</div>
      ) : null}

      {results && results.length === 0 ? (
        <p className="text-sm text-slate-500">Tulemusi ei leitud.</p>
      ) : null}

      {results && results.length > 0 ? (
        <>
          <p className="mb-2 text-xs text-slate-500">{results.length} tulemust</p>

          {/* Mobiil: kaardid */}
          <div className="space-y-3 md:hidden">
            {results.map((p) => (
              <div key={p.id} className="rounded-lg border border-slate-200 bg-white p-3">
                <div className="flex gap-3">
                  {p.thumbnail ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={p.thumbnail} alt="" className="h-14 w-14 shrink-0 rounded object-contain" />
                  ) : (
                    <div className="h-14 w-14 shrink-0 rounded bg-slate-100" />
                  )}
                  <div className="min-w-0">
                    <a
                      href={`/toode/${p.handle}`}
                      target="_blank"
                      rel="noreferrer"
                      className="line-clamp-2 text-sm font-medium text-indigo-700 hover:underline"
                      title={p.title + (p.supplier_sku ? " · " + p.supplier_sku : "")}
                    >
                      {etName(p, locale)}
                    </a>
                    <div className="mt-1 text-xs text-slate-600">
                      {p.supplier.name || "tarnija teadmata"}
                    </div>
                  </div>
                </div>
                <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
                  <dt className="text-slate-400">Tarnija SKU</dt>
                  <dd className="font-mono">
                    {p.supplier_sku || "—"}
                    {p.supplier_sku ? <CopyButton value={p.supplier_sku} /> : null}
                  </dd>
                  <dt className="text-slate-400">EAN</dt>
                  <dd className="font-mono">{p.ean || "—"}</dd>
                  <dt className="text-slate-400">Müügihind</dt>
                  <dd>{eur(p.sell_gross)}</dd>
                  <dt className="text-slate-400">Ostuhind</dt>
                  <dd>{eur(p.cost_net)}</dd>
                  <dt className="text-slate-400">Marginaal</dt>
                  <dd>
                    {pct(p.margin)}
                    <MarginBadge source={p.margin_source} />
                  </dd>
                  <dt className="text-slate-400">Laoseis</dt>
                  <dd>{p.in_stock == null ? "—" : p.in_stock ? "laos" : "otsas"}</dd>
                </dl>
                {p.supplier_url ? (
                  <a
                    href={p.supplier_url}
                    target="_blank"
                    rel="noreferrer"
                    className="mt-2 inline-block text-xs text-indigo-600 hover:underline"
                  >
                    → tarnija tooteleht
                  </a>
                ) : null}
              </div>
            ))}
          </div>

          {/* Laud: tabel */}
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full min-w-[920px] border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-left text-xs text-slate-500">
                  <th className="py-2 pr-3">Toode</th>
                  <th className="py-2 pr-3">Tarnija</th>
                  <th className="py-2 pr-3">Tarnija SKU</th>
                  <th className="py-2 pr-3">EAN</th>
                  <th className="py-2 pr-3 text-right">Müügihind</th>
                  <th className="py-2 pr-3 text-right">Ostuhind</th>
                  <th className="py-2 pr-3 text-right">Marginaal</th>
                  <th className="py-2 pr-3">Laoseis</th>
                  <th className="py-2">Link</th>
                </tr>
              </thead>
              <tbody>
                {results.map((p) => (
                  <tr key={p.id} className="border-b border-slate-100 align-top">
                    <td className="py-2 pr-3">
                      <div className="flex items-center gap-2">
                        {p.thumbnail ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={p.thumbnail} alt="" className="h-9 w-9 shrink-0 rounded object-contain" />
                        ) : (
                          <div className="h-9 w-9 shrink-0 rounded bg-slate-100" />
                        )}
                        <a
                          href={`/toode/${p.handle}`}
                          target="_blank"
                          rel="noreferrer"
                          className="line-clamp-2 max-w-[260px] text-indigo-700 hover:underline"
                          title={p.title + (p.supplier_sku ? " · " + p.supplier_sku : "")}
                        >
                          {etName(p, locale)}
                        </a>
                      </div>
                    </td>
                    <td className="py-2 pr-3">{p.supplier.name || "—"}</td>
                    <td className="py-2 pr-3 font-mono whitespace-nowrap">
                      {p.supplier_sku || "—"}
                      {p.supplier_sku ? <CopyButton value={p.supplier_sku} /> : null}
                    </td>
                    <td className="py-2 pr-3 font-mono">{p.ean || "—"}</td>
                    <td className="py-2 pr-3 text-right whitespace-nowrap">{eur(p.sell_gross)}</td>
                    <td className="py-2 pr-3 text-right whitespace-nowrap">{eur(p.cost_net)}</td>
                    <td className="py-2 pr-3 text-right whitespace-nowrap">
                      {pct(p.margin)}
                      <MarginBadge source={p.margin_source} />
                    </td>
                    <td className="py-2 pr-3">{p.in_stock == null ? "—" : p.in_stock ? "laos" : "otsas"}</td>
                    <td className="py-2">
                      {p.supplier_url ? (
                        <a href={p.supplier_url} target="_blank" rel="noreferrer" className="text-indigo-600 hover:underline">
                          tooteleht
                        </a>
                      ) : (
                        "—"
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <p className="mt-3 text-[11px] text-slate-400">
            Marginaal-silt: <strong>salvestatud</strong> = hinnastamise-mootorist (autoriteetne) ·{" "}
            <strong>arvutatud</strong> = tuletatud müügihinnast · <strong>täpsustamata</strong> = astme-piiril
            kahemõtteline (ei oletata). Ostuhind on neto (ilma KM-ta).
          </p>
        </>
      ) : null}
    </div>
  )
}
