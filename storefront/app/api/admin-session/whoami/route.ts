import { NextResponse } from "next/server"
import { readAdminSession } from "@/lib/admin-session"

export const dynamic = "force-dynamic"

export async function GET() {
  const session = await readAdminSession()
  if (!session) {
    // Mitte-admin külastaja EI ole viga — tavaseisund igal avalikul lehel.
    // Tagasta 200 {admin:false} (MITTE 401), et brauseri konsool jääks puhtaks
    // (AdminProvider fetchib seda iga lehe mount'il — vt launch-QA 2026-12-13).
    return NextResponse.json({ admin: false })
  }
  return NextResponse.json({
    admin: true,
    email: session.email,
    role: session.role,
    channel: session.channel,
    name: session.name,
  })
}
