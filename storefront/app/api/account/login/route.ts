import { NextRequest } from "next/server"
import { medusaProxy } from "@/lib/medusa-proxy"
import { jsonCL } from "@/lib/json-response"
import { isValidEmail } from "@/lib/validation"

// SAMA-ORIGIN auth-proxy (LEID 1, 2026-12-14) — vt register/route.ts.
export async function POST(req: NextRequest) {
  let body: { email?: unknown; password?: unknown }
  try {
    body = await req.json()
  } catch {
    return jsonCL({ message: "Invalid request body" }, { status: 400 })
  }
  const { email, password } = body
  if (!isValidEmail(email) || typeof password !== "string" || password.length < 1 || password.length > 256) {
    return jsonCL({ message: "Invalid email or password" }, { status: 400 })
  }

  try {
    const res = await medusaProxy("/auth/customer/emailpass", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) {
      return jsonCL({ message: data.message || "Invalid email or password" }, { status: res.status })
    }
    return jsonCL({ token: data.token }, { status: 200 })
  } catch {
    return jsonCL({ message: "Failed to connect to server" }, { status: 503 })
  }
}
