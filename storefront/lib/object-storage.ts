/**
 * object-storage.ts — SSoT Scaleway Object Storage (S3-ühilduv) upload + loe.
 *
 * ÜKS helper, MITU kutsujat (HARD RULE #5 muster):
 *   - PUBLIC bucket  (SCW_S3_BUCKET_PUBLIC)  → Outlet-fotod (avalik URL, serveeritakse otse).
 *   - PRIVATE bucket (SCW_S3_BUCKET_PRIVATE) → kliendi RMA-fotod (ISIKUANDMED: aadressisildid,
 *     näod, kodu) → EI avalik; XL Admin näeb AINULT ajutise allkirjastatud lingiga.
 *
 * Pildi-töötlus (processImage) on JAGATUD mõlema kutsuja vahel:
 *   - MIME-valideerimine (ainult pildid),
 *   - resize-cap (mälu + salvestus),
 *   - RE-ENCODE webp'iks → EEMALDAB EXIF/GPS metaandmed (sharp ei säilita metaandmeid, kui
 *     withMetadata() EI kutsuta — nii GPS-koordinaadid/kaamera-info ei leki privaatsesse- gi).
 *
 * Konfiguratsioon loetakse env-ist laisalt (runtime), et build ei nõua võtmeid.
 * isConfigured() === false → kutsuja langeb tagasi (nt category-thumb → lokaalne ketas).
 *
 * TÕENDATUD (2026-12-22, Scaleway docs): endpoint = https://s3.<region>.scw.cloud;
 * region nt pl-waw (Varssavi) / fr-par (Pariis) / nl-ams (Amsterdam). Public/private =
 * bucket-tasandi ACL/poliitika (MITTE IAM). IAM-poliitika projekti-skoop piirab võtme ühele
 * projektile → võti EI näe teise projekti (backup) bucketit. Vt docs/runbooks/scaleway-outlet-fotod.md.
 */
import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  DeleteObjectCommand,
  ListObjectsV2Command,
} from "@aws-sdk/client-s3"
import { getSignedUrl } from "@aws-sdk/s3-request-presigner"
import sharp from "sharp"

export type Visibility = "public" | "private"

// ── MIME + suurus (ülemine piir enne töötlust; processImage resize'b niikuinii) ──
export const ALLOWED_IMAGE_MIME = ["image/jpeg", "image/png", "image/webp", "image/avif", "image/gif"]
export const MAX_UPLOAD_BYTES = 8 * 1024 * 1024 // 8 MB tooras (telefonifoto) — enne töötlust

type ScwConfig = {
  endpoint: string
  region: string
  bucketPublic: string
  bucketPrivate: string
  accessKey: string
  secretKey: string
}

let _cached: ScwConfig | null | undefined

function loadConfig(): ScwConfig | null {
  if (_cached !== undefined) return _cached
  const endpoint = process.env.SCW_S3_ENDPOINT?.trim()
  const region = process.env.SCW_S3_REGION?.trim()
  const bucketPublic = process.env.SCW_S3_BUCKET_PUBLIC?.trim()
  const bucketPrivate = process.env.SCW_S3_BUCKET_PRIVATE?.trim()
  const accessKey = process.env.SCW_ACCESS_KEY?.trim()
  const secretKey = process.env.SCW_SECRET_KEY?.trim()
  if (!endpoint || !region || !bucketPublic || !bucketPrivate || !accessKey || !secretKey) {
    _cached = null
    return null
  }
  _cached = { endpoint, region, bucketPublic, bucketPrivate, accessKey, secretKey }
  return _cached
}

/** Kas Scaleway on seadistatud (kõik 6 env olemas)? false → kutsuja langeb tagasi. */
export function isObjectStorageConfigured(): boolean {
  return loadConfig() !== null
}

let _client: S3Client | null = null
function client(cfg: ScwConfig): S3Client {
  if (_client) return _client
  _client = new S3Client({
    endpoint: cfg.endpoint,
    region: cfg.region,
    credentials: { accessKeyId: cfg.accessKey, secretAccessKey: cfg.secretKey },
    forcePathStyle: false, // Scaleway toetab virtual-host stiili (<bucket>.s3.<region>.scw.cloud)
  })
  return _client
}

function bucketFor(cfg: ScwConfig, v: Visibility): string {
  return v === "public" ? cfg.bucketPublic : cfg.bucketPrivate
}

export type ProcessedImage = { buffer: Buffer; contentType: "image/webp"; width: number; height: number }

/**
 * processImage — JAGATUD töötlus (HARD #5 üks-transform). Valideerib pildi, resize'b cap'ini,
 * re-encode'b webp'iks → EEMALDAB EXIF/GPS (sharp ei kirjuta metaandmeid tagasi).
 * Viskab Error'i, kui sisend pole kehtiv pilt.
 */
export async function processImage(
  input: Buffer,
  opts: { maxDim?: number; quality?: number } = {}
): Promise<ProcessedImage> {
  const maxDim = opts.maxDim ?? 1600
  const quality = opts.quality ?? 82
  const img = sharp(input, { failOn: "error" }).rotate() // rotate() rakendab EXIF-orientatsiooni, siis metaandmed kaovad
  const meta = await img.metadata()
  if (!meta.format || !["jpeg", "jpg", "png", "webp", "avif", "gif", "tiff"].includes(meta.format)) {
    throw new Error("Not a supported image")
  }
  const out = await img
    .resize(maxDim, maxDim, { fit: "inside", withoutEnlargement: true })
    .webp({ quality })
    // EI kutsu withMetadata() → EXIF/GPS/kaamera-info EEMALDATUD
    .toBuffer({ resolveWithObject: true })
  return { buffer: out.data, contentType: "image/webp", width: out.info.width, height: out.info.height }
}

/**
 * putImage — töötleb (processImage) ja laeb objekti üles.
 *   visibility="public"  → PUBLIC bucket, ACL public-read → otse-URL.
 *   visibility="private" → PRIVATE bucket, ACL puudub (privaatne) → ainult allkirjastatud link.
 * Tagastab { key, url } — public: otse-URL; private: null (kasuta getPrivateSignedUrl).
 */
export async function putImage(args: {
  key: string
  data: Buffer
  visibility: Visibility
  maxDim?: number
}): Promise<{ key: string; url: string | null; bytes: number; width: number; height: number }> {
  const cfg = loadConfig()
  if (!cfg) throw new Error("Object storage not configured (SCW_* env puudub)")
  const processed = await processImage(args.data, { maxDim: args.maxDim })
  const bucket = bucketFor(cfg, args.visibility)
  await client(cfg).send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: args.key,
      Body: processed.buffer,
      ContentType: processed.contentType,
      ACL: args.visibility === "public" ? "public-read" : undefined,
      CacheControl: args.visibility === "public" ? "public, max-age=31536000, immutable" : "private, no-store",
    })
  )
  const url =
    args.visibility === "public" ? `${cfg.endpoint.replace(/\/$/, "")}/${bucket}/${args.key}` : null
  return { key: args.key, url, bytes: processed.buffer.length, width: processed.width, height: processed.height }
}

/**
 * getPrivateSignedUrl — ajutine allkirjastatud loe-link PRIVAATSELE objektile (XL Admin RMA-fotod).
 * expiresIn sekundites (vaikimisi 300s = 5 min). Isikuandmed → lühike eluiga.
 */
export async function getPrivateSignedUrl(key: string, expiresIn = 300): Promise<string> {
  const cfg = loadConfig()
  if (!cfg) throw new Error("Object storage not configured")
  return getSignedUrl(
    client(cfg),
    new GetObjectCommand({ Bucket: cfg.bucketPrivate, Key: key }),
    { expiresIn }
  )
}

/** objectExists — kas objekt on olemas (test / idempotentsus). */
export async function objectExists(key: string, visibility: Visibility): Promise<boolean> {
  const cfg = loadConfig()
  if (!cfg) return false
  try {
    await client(cfg).send(new HeadObjectCommand({ Bucket: bucketFor(cfg, visibility), Key: key }))
    return true
  } catch {
    return false
  }
}

/** deleteObject — eemalda objekt (nt RMA tühistamisel / undo). */
export async function deleteObject(key: string, visibility: Visibility): Promise<void> {
  const cfg = loadConfig()
  if (!cfg) throw new Error("Object storage not configured")
  await client(cfg).send(new DeleteObjectCommand({ Bucket: bucketFor(cfg, visibility), Key: key }))
}

/**
 * probeBucketAccess — proovib suvalist bucketit lugeda (ListObjectsV2, maxKeys 1).
 * Kasutatakse ISOLATSIOONI-TESTIKS: kas see võti näeb backup-bucketit?
 * accessible=false + code AccessDenied/NoSuchBucket → ISOLATSIOON OK (võti EI näe).
 * accessible=true → ISOLATSIOON KATKI (võtmel on liiga lai skoop).
 */
export async function probeBucketAccess(
  bucketName: string
): Promise<{ accessible: boolean; code: string; keys?: number }> {
  const cfg = loadConfig()
  if (!cfg) return { accessible: false, code: "NOT_CONFIGURED" }
  try {
    const r = await client(cfg).send(new ListObjectsV2Command({ Bucket: bucketName, MaxKeys: 1 }))
    return { accessible: true, code: "OK", keys: r.KeyCount ?? 0 }
  } catch (e: any) {
    const code = e?.Code || e?.name || e?.$metadata?.httpStatusCode?.toString() || "ERROR"
    return { accessible: false, code: String(code) }
  }
}

export const objectStorageEndpoint = () => loadConfig()?.endpoint ?? null

/** Bucketi nimi antud nähtavuse jaoks (foto-viite salvestamiseks DB-sse). null = pole seadistatud. */
export function objectStorageBucket(v: Visibility): string | null {
  const cfg = loadConfig()
  if (!cfg) return null
  return bucketFor(cfg, v)
}
