/**
 * password-hash — XL Admini kasutajate paroolide räsistus (B.5).
 *
 * MIKS scrypt (Node crypto), mitte bcrypt: 0 uut sõltuvust (bcrypt vajab natiivset
 * build-i → konteineri-risk), scrypt on sisseehitatud + memory-hard + turvaline.
 *
 * Vorming (üks string DB-s, veerg xl_admin_user.password_hash):
 *   scrypt$<N>$<saltHex>$<hashHex>
 * N = cost (2^N). Salt 16 baiti, hash 64 baiti. Võrdlus timing-safe.
 *
 * HARD RULE #11: parooli ega räsi VÄÄRTUST ei logita kunagi.
 */

import { randomBytes, scrypt as _scrypt, timingSafeEqual, type ScryptOptions } from "crypto"
import { promisify } from "util"

const scrypt = promisify(_scrypt) as (
  password: string | Buffer,
  salt: string | Buffer,
  keylen: number,
  options: ScryptOptions,
) => Promise<Buffer>

const COST = 15 // 2^15 = 32768 — mõistlik tasakaal (login harv, mitte bulk)
const KEYLEN = 64
const SALT_BYTES = 16
// N=2^15 nõuab mälu 128*N*r ≈ 33.5MB (r=8) → ületab Node scrypt vaikimisi maxmem (32MB)
// ja annab ERR_CRYPTO_INVALID_SCRYPT_PARAMS. Tõstame maxmem → 64MB (kehtib hash+verify).
const MAXMEM = 64 * 1024 * 1024

/** Räsib parooli → 'scrypt$N$saltHex$hashHex'. */
export async function hashPassword(password: string): Promise<string> {
  if (!password || password.length < 8) {
    throw new Error("Parool peab olema vähemalt 8 märki")
  }
  const salt = randomBytes(SALT_BYTES)
  const derived = await scrypt(password, salt, KEYLEN, { N: 1 << COST, maxmem: MAXMEM })
  return `scrypt$${COST}$${salt.toString("hex")}$${derived.toString("hex")}`
}

/** Kontrollib parooli salvestatud räsi vastu. Timing-safe. Vigane vorming → false. */
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  try {
    const parts = stored.split("$")
    if (parts.length !== 4 || parts[0] !== "scrypt") return false
    const cost = Number(parts[1])
    const salt = Buffer.from(parts[2], "hex")
    const expected = Buffer.from(parts[3], "hex")
    if (!Number.isInteger(cost) || cost < 10 || cost > 20) return false
    const derived = await scrypt(password, salt, expected.length, { N: 1 << cost, maxmem: MAXMEM })
    if (derived.length !== expected.length) return false
    return timingSafeEqual(derived, expected)
  } catch {
    return false
  }
}
