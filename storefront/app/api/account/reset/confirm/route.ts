import { NextRequest } from "next/server"
import { medusaProxy } from "@/lib/medusa-proxy"
import { jsonCL } from "@/lib/json-response"

// Parooli-taastamise KINNITUS (LEID 2, 2026-12-14): uus parool + reset-token (kirjast).
// Medusa POST /auth/customer/emailpass/update Authorization: Bearer <reset_token> + {password}.
// entity_id tuleb valideeritud tokenist (Medusa). Token aegub 15 min (Medusa vaikeseade) +
// on ühekordne (Medusa token-mudel). SAMA-ORIGIN (LEID 1 muster).
export async function POST(req: NextRequest) {
  let body: { token?: unknown; password?: unknown }
  try {
    body = await req.json()
  } catch {
    return jsonCL({ message: "Invalid request body" }, { status: 400 })
  }
  const { token, password } = body
  if (typeof token !== "string" || !/^[A-Za-z0-9._-]+$/.test(token) || token.length > 4096) {
    return jsonCL({ message: "Invalid or expired reset link" }, { status: 400 })
  }
  if (typeof password !== "string" || password.length < 8 || password.length > 256) {
    return jsonCL({ message: "Password must be at least 8 characters" }, { status: 400 })
  }

  try {
    const res = await medusaProxy("/auth/customer/emailpass/update", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify({ password }),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) {
      // Aegunud/kasutatud token → Medusa 401 → kliendile selge "link aegunud" sõnum.
      return jsonCL(
        { message: data.message || "Reset link is invalid or expired" },
        { status: res.status === 401 ? 401 : res.status }
      )
    }
    return jsonCL({ success: true }, { status: 200 })
  } catch {
    return jsonCL({ message: "Failed to connect to server" }, { status: 503 })
  }
}
