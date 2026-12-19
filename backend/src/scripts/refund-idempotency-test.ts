/**
 * refund-idempotency-test — tõestab B.6 refund-turvalisuse (Tarmo (d), 2026-12-19).
 *
 * TEST 1 — sama päring 2× → 1 refund: performRefund sama idempotencyKey'ga kaks korda →
 *          väline refundFn kutsutakse TÄPSELT 1× (teine kord ledger NO-OP, alreadyDone=true).
 * TEST 2 — katkestus poolel teel → kordus EI tee teist: eel-sisesta 'pending' rida (simuleerib
 *          krahhi PÄRAST claim'i, ENNE Montonio-kutset) → performRefund sama võtmega → väline
 *          refundFn kutsutakse 0× (ledger näeb pending → NO-OP). Raha EI liigu teist korda.
 *
 * Jookseb konteineris: `docker exec <medusa> node /app/src/scripts/refund-idempotency-test.js`
 *   (DATABASE_URL konteineri-env'ist; päris staging-DB; sisestatud FAKE refundFn → Montonio't EI puudu).
 *   Puhastab enda testi-read (montonio_refund + xl_admin_action_log) lõpus.
 */
import { performRefund, type RefundFn } from "../lib/refund-ledger.js"
import { makePgClient } from "../modules/cms/db.js"

async function cleanup(keys: string[]): Promise<void> {
  const pg = makePgClient()
  await pg.connect()
  try {
    await pg.query(`DELETE FROM montonio_refund WHERE idempotency_key = ANY($1)`, [keys])
    await pg.query(`DELETE FROM xl_admin_action_log WHERE entity_type='refund' AND entity_id = ANY($1)`, [keys])
  } finally {
    await pg.end()
  }
}

async function main(): Promise<void> {
  const ts = Date.now()
  const keyA = `test-idem-${ts}-A`
  const keyB = `test-idem-${ts}-B`
  const results: string[] = []
  let ok = true

  // ===== TEST 1 — sama võti 2× → refundFn 1× =====
  let calls = 0
  const fake: RefundFn = async () => {
    calls++
    return { uuid: `fake-${calls}`, status: "PENDING" }
  }
  const r1 = await performRefund(
    { idempotencyKey: keyA, paymentUuid: "test-order-A", amountCents: 1000, reason: "test" },
    fake
  )
  const r2 = await performRefund(
    { idempotencyKey: keyA, paymentUuid: "test-order-A", amountCents: 1000, reason: "test" },
    fake
  )
  const t1 = calls === 1 && r1.alreadyDone === false && r2.alreadyDone === true
  results.push(
    `TEST 1 (sama võti 2× → 1 refund): refundFn-kutseid=${calls} (ootus 1), ` +
      `r1.alreadyDone=${r1.alreadyDone}, r2.alreadyDone=${r2.alreadyDone} → ${t1 ? "PASS" : "FAIL"}`
  )
  ok = ok && t1

  // ===== TEST 2 — krahh pending → kordus EI tee teist =====
  const pg = makePgClient()
  await pg.connect()
  try {
    await pg.query(
      `INSERT INTO montonio_refund (idempotency_key, payment_uuid, amount_cents, status)
       VALUES ($1,$2,$3,'pending')`,
      [keyB, "test-order-B", 2000]
    )
  } finally {
    await pg.end()
  }
  let calls2 = 0
  const fake2: RefundFn = async () => {
    calls2++
    return { uuid: "fake-B", status: "PENDING" }
  }
  const r3 = await performRefund(
    { idempotencyKey: keyB, paymentUuid: "test-order-B", amountCents: 2000, reason: "test" },
    fake2
  )
  const t2 = calls2 === 0 && r3.alreadyDone === true
  results.push(
    `TEST 2 (krahh pending → kordus EI tee teist): refundFn-kutseid=${calls2} (ootus 0), ` +
      `alreadyDone=${r3.alreadyDone} → ${t2 ? "PASS" : "FAIL"}`
  )
  ok = ok && t2

  await cleanup([keyA, keyB])
  console.log(results.join("\n"))
  console.log(ok ? "✅ KÕIK TESTID ROHELINE (2/2)" : "❌ TEST(ID) KUKKUS")
  process.exit(ok ? 0 : 1)
}

main().catch((e) => {
  console.error("TEST ERROR:", e)
  process.exit(1)
})
