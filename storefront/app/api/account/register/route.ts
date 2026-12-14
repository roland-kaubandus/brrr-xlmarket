import { NextRequest } from "next/server"
import { medusaProxy } from "@/lib/medusa-proxy"
import { jsonCL } from "@/lib/json-response"
import { isValidEmail } from "@/lib/validation"

// SAMA-ORIGIN auth-proxy (LEID 1, 2026-12-14): klient EI tohi kutsuda medusa:9000 otse
// (sisehost brauseris → mixed-content + lahendamatu host). Marsruut server-side'i kaudu,
// kus NEXT_PUBLIC_MEDUSA_URL resolvub konteineris. localStorage-JWT mudel säilib
// (token tagastatakse kliendile, klient hoiab localStorage'is nagu enne).
export async function POST(req: NextRequest) {
  let body: { email?: unknown; password?: unknown }
  try {
    body = await req.json()
  } catch {
    return jsonCL({ message: "Invalid request body" }, { status: 400 })
  }
  const { email, password } = body
  if (!isValidEmail(email)) {
    return jsonCL({ message: "Invalid email" }, { status: 400 })
  }
  if (typeof password !== "string" || password.length < 8 || password.length > 256) {
    return jsonCL({ message: "Password must be at least 8 characters" }, { status: 400 })
  }

  try {
    const res = await medusaProxy("/auth/customer/emailpass/register", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) {
      return jsonCL({ message: data.message || "Registration failed" }, { status: res.status })
    }
    return jsonCL({ token: data.token }, { status: 200 })
  } catch {
    return jsonCL({ message: "Failed to connect to server" }, { status: 503 })
  }
}
