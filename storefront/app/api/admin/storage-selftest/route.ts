/**
 * /api/admin/storage-selftest — Scaleway objekt-salvestuse test-tööriist (ÜL.1 testid).
 * ADMIN-ONLY (readAdminSession). EI puutu kliendi-andmeid — laeb ainult genereeritud test-pildi.
 *
 * GET  → { configured, endpoint } (kiire staatus)
 * POST { probeBucket?: string, keep?: boolean } →
 *   - laeb genereeritud test-pildi PUBLIC + PRIVATE bucketisse,
 *   - kontrollib objectExists (PERSISTENTSUS: jäta alles `keep:true`, redeploy järel POST uuesti → exists),
 *   - tagastab public otse-URL + private allkirjastatud link (5 min),
 *   - probeBucket antud → proovib seda bucketit lugeda (ISOLATSIOON: backup-bucket → accessible:false ⇒ OK).
 *
 * Test 1 (upload püsib redeploy üle): POST {keep:true} → märgib key; redeploy; POST {keep:true} uuesti
 *   → vastus näitab public_exists:true / private_exists:true enne uut uploadi = objekt elas üle.
 * Test 2 (võti ei näe backup-bucketit): POST {probeBucket:"<backup-bucket-nimi>"}
 *   → probe.accessible MUST olla false (code AccessDenied/NoSuchBucket) = isolatsioon OK.
 */
import { NextRequest, NextResponse } from "next/server"
import sharp from "sharp"
import { readAdminSession } from "@/lib/admin-session"
import {
  isObjectStorageConfigured,
  objectStorageEndpoint,
  putImage,
  getPrivateSignedUrl,
  objectExists,
  deleteObject,
  probeBucketAccess,
} from "@/lib/object-storage"

export const dynamic = "force-dynamic"
export const runtime = "nodejs"
export const maxDuration = 30

const TEST_KEY = "selftest/scaleway-selftest.webp"

export async function GET() {
  const session = await readAdminSession()
  if (!session) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 })
  return NextResponse.json({ ok: true, configured: isObjectStorageConfigured(), endpoint: objectStorageEndpoint() })
}

export async function POST(req: NextRequest) {
  const session = await readAdminSession()
  if (!session) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 })
  if (!isObjectStorageConfigured())
    return NextResponse.json({ ok: false, error: "Scaleway EI ole seadistatud (SCW_* env puudub)" }, { status: 503 })

  const body = await req.json().catch(() => ({}))
  const probeBucket: string | undefined = typeof body.probeBucket === "string" ? body.probeBucket.trim() : undefined
  const keep: boolean = body.keep === true

  // Kontrolli persistentsust ENNE uut uploadi (kas eelmine POST jättis objekti alles?)
  const publicExistedBefore = await objectExists(TEST_KEY, "public")
  const privateExistedBefore = await objectExists(TEST_KEY, "private")

  // Genereeri väike test-pilt (ei puuduta kliendi-andmeid)
  const testImg = await sharp({
    create: { width: 64, height: 64, channels: 3, background: { r: 30, g: 120, b: 90 } },
  })
    .png()
    .toBuffer()

  const pub = await putImage({ key: TEST_KEY, data: testImg, visibility: "public" })
  const priv = await putImage({ key: TEST_KEY, data: testImg, visibility: "private" })
  const signed = await getPrivateSignedUrl(TEST_KEY, 300)

  let probe: { accessible: boolean; code: string; keys?: number } | null = null
  if (probeBucket) probe = await probeBucketAccess(probeBucket)

  if (!keep) {
    await deleteObject(TEST_KEY, "public").catch(() => {})
    await deleteObject(TEST_KEY, "private").catch(() => {})
  }

  return NextResponse.json({
    ok: true,
    actor: session.email,
    public_existed_before: publicExistedBefore,
    private_existed_before: privateExistedBefore,
    public_url: pub.url,
    private_signed_url: signed,
    private_signed_expires_s: 300,
    kept: keep,
    probe_bucket: probeBucket ?? null,
    probe,
    note:
      "PERSISTENTSUS: keep:true, siis redeploy, siis POST uuesti → *_existed_before:true. " +
      "ISOLATSIOON: probe.accessible peab backup-bucketil olema false.",
  })
}
