import { NextRequest } from "next/server"
import { medusaProxy } from "@/lib/medusa-proxy"
import { jsonCL } from "@/lib/json-response"
import { bearerFrom } from "@/lib/account-proxy"

// GET /store/customers/me Bearer-tokeniga. SAMA-ORIGIN (LEID 1).
// Token vigane/aegunud → Medusa 401 → tagastame 200 {customer:null}, et klient saaks
// graatsiliselt login'ile suunata (nagu vana getCustomer → null). EI ole konsooliviga.
export async function GET(req: NextRequest) {
  const token = bearerFrom(req)
  if (!token) return jsonCL({ customer: null }, { status: 200 })

  try {
    const res = await medusaProxy("/store/customers/me", {
      headers: { Authorization: `Bearer ${token}` },
    })
    if (!res.ok) return jsonCL({ customer: null }, { status: 200 })
    const data = await res.json().catch(() => ({}))
    return jsonCL({ customer: data.customer || null }, { status: 200 })
  } catch {
    return jsonCL({ customer: null }, { status: 200 })
  }
}
