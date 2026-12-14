import { NextRequest } from "next/server"
import { medusaProxy } from "@/lib/medusa-proxy"
import { jsonCL } from "@/lib/json-response"
import { bearerFrom } from "@/lib/account-proxy"

// GET /store/orders Bearer-tokeniga. SAMA-ORIGIN (LEID 1).
// Viga/aegunud token → 200 {orders:[]} (nagu vana getOrders → []), mitte konsooliviga.
export async function GET(req: NextRequest) {
  const token = bearerFrom(req)
  if (!token) return jsonCL({ orders: [] }, { status: 200 })

  try {
    const res = await medusaProxy("/store/orders", {
      headers: { Authorization: `Bearer ${token}` },
    })
    if (!res.ok) return jsonCL({ orders: [] }, { status: 200 })
    const data = await res.json().catch(() => ({}))
    return jsonCL({ orders: data.orders || [] }, { status: 200 })
  } catch {
    return jsonCL({ orders: [] }, { status: 200 })
  }
}
