import { NextRequest, NextResponse } from "next/server"
import {
  validateVatVies,
  lookupEstonianCompany,
  parseVatNumber,
} from "@/lib/b2b-validate"

// B2B andmete kontroll (SSoT = lib/b2b-validate.ts). Server-side fetch VIES + äriregistrisse
// (ei lekita kliendi-IP-d ametlikele teenustele, väldib CORS-i). KM-i EI muuda — kõigile 24%
// (vt config/locales/<xx>.json vat.reverseChargeEnabled:false). Kontroll = AINULT andmete õigsus.
//
// Request:  { action: "vat" | "reg", value: string }
// Response: { type, parsed?, result }  — teade lahendab klient b2bMessage() kaudu (locale kliendi käes).

export const runtime = "nodejs"

export async function POST(req: NextRequest) {
  let body: Record<string, unknown>
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 })
  }

  const action = typeof body.action === "string" ? body.action : ""
  const value = typeof body.value === "string" ? body.value.trim() : ""

  if (!value) {
    return NextResponse.json({ error: "value is required" }, { status: 400 })
  }
  if (value.length > 64) {
    return NextResponse.json({ error: "value too long" }, { status: 400 })
  }

  if (action === "vat") {
    const parsed = parseVatNumber(value, "EE")
    if (!parsed) {
      return NextResponse.json({
        type: "vat",
        parsed: null,
        result: { checked: false, reason: "bad_format" },
      })
    }
    const result = await validateVatVies(parsed.countryCode, parsed.number)
    return NextResponse.json({ type: "vat", parsed, result })
  }

  if (action === "reg") {
    const result = await lookupEstonianCompany(value)
    return NextResponse.json({ type: "reg", result })
  }

  return NextResponse.json({ error: "unknown action" }, { status: 400 })
}
