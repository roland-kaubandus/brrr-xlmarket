/**
 * Tellimuse staatuse-sildid (eesti) + ühtne pill-komponent.
 * Jagatud loend-lehe ja detail-lehe vahel (üks SSoT siltide jaoks).
 */
import React from "react"

export type StatusTone = "green" | "amber" | "red" | "slate" | "blue"

const TONE: Record<StatusTone, string> = {
  green: "bg-emerald-100 text-emerald-800",
  amber: "bg-amber-100 text-amber-800",
  red: "bg-red-100 text-red-800",
  slate: "bg-slate-100 text-slate-700",
  blue: "bg-sky-100 text-sky-800",
}

export function StatusPill({ label, tone }: { label: string; tone: StatusTone }) {
  return (
    <span className={`inline-block rounded px-2 py-0.5 text-xs font-medium ${TONE[tone]}`}>{label}</span>
  )
}

export function paymentLabel(status: string): { label: string; tone: StatusTone } {
  switch (status) {
    case "captured":
      return { label: "Makstud", tone: "green" }
    case "authorized":
      return { label: "Autoriseeritud", tone: "blue" }
    case "partially_captured":
      return { label: "Osal. makstud", tone: "amber" }
    case "refunded":
      return { label: "Tagastatud", tone: "slate" }
    case "partially_refunded":
      return { label: "Osal. tagastatud", tone: "amber" }
    case "canceled":
      return { label: "Tühistatud", tone: "red" }
    case "not_paid":
    case "awaiting":
      return { label: "Maksmata", tone: "red" }
    default:
      return { label: status || "—", tone: "slate" }
  }
}

export function fulfillmentLabel(status: string): { label: string; tone: StatusTone } {
  switch (status) {
    case "fulfilled":
      return { label: "Väljastatud", tone: "green" }
    case "partially_fulfilled":
      return { label: "Osal. väljastatud", tone: "amber" }
    case "shipped":
      return { label: "Saadetud", tone: "green" }
    case "partially_shipped":
      return { label: "Osal. saadetud", tone: "amber" }
    case "delivered":
      return { label: "Kohale toimetatud", tone: "green" }
    case "canceled":
      return { label: "Tühistatud", tone: "red" }
    case "not_fulfilled":
      return { label: "Väljastamata", tone: "slate" }
    default:
      return { label: status || "—", tone: "slate" }
  }
}

export function returnLabel(status: string): { label: string; tone: StatusTone } {
  switch (status) {
    case "received":
      return { label: "Saabunud", tone: "green" }
    case "partially_received":
      return { label: "Osal. saabunud", tone: "amber" }
    case "requested":
    case "open":
      return { label: "Avatud", tone: "amber" }
    case "canceled":
      return { label: "Tühistatud", tone: "red" }
    default:
      return { label: status || "—", tone: "slate" }
  }
}
