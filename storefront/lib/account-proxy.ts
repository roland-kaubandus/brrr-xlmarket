import { NextRequest } from "next/server"

// Loeb kliendi JWT (localStorage-mudel) Authorization-päisest ja valideerib kuju.
// Token on KASUTAJA enda oma (mitte saladus meie mõttes) — edastatakse server-side'i
// kaudu Medusa'sse (sama-origin, EI mingit mixed-content). Tagastab null kui puudub/vigane.
export function bearerFrom(req: NextRequest): string | null {
  const h = req.headers.get("authorization") || ""
  const m = /^Bearer\s+([A-Za-z0-9._-]+)$/.exec(h.trim())
  return m ? m[1] : null
}
