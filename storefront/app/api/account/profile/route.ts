import { NextRequest } from "next/server"
import { medusaProxy } from "@/lib/medusa-proxy"
import { jsonCL } from "@/lib/json-response"
import { bearerFrom } from "@/lib/account-proxy"
import { isValidEmail } from "@/lib/validation"

// Loob kliendi-profiili (POST /store/customers) Bearer-tokeniga. SAMA-ORIGIN (LEID 1).
export async function POST(req: NextRequest) {
  const token = bearerFrom(req)
  if (!token) return jsonCL({ message: "Unauthorized" }, { status: 401 })

  let body: { email?: unknown; first_name?: unknown; last_name?: unknown }
  try {
    body = await req.json()
  } catch {
    return jsonCL({ message: "Invalid request body" }, { status: 400 })
  }
  const { email, first_name, last_name } = body
  if (!isValidEmail(email)) return jsonCL({ message: "Invalid email" }, { status: 400 })
  const fn = typeof first_name === "string" ? first_name.slice(0, 100) : ""
  const ln = typeof last_name === "string" ? last_name.slice(0, 100) : ""

  try {
    const res = await medusaProxy("/store/customers", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify({ email, first_name: fn, last_name: ln }),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) {
      return jsonCL({ message: data.message || "Failed to create profile" }, { status: res.status })
    }
    return jsonCL({ customer: data.customer }, { status: 200 })
  } catch {
    return jsonCL({ message: "Failed to connect to server" }, { status: 503 })
  }
}
