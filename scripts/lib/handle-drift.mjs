// handle-drift.mjs — P11 TURVAVÕRK (puhas loogika, IO-vaba → testitav).
//
// EESMÄRK (HARD RULE #6): kui mõni toode muudab `product.handle`-it DB-s ILMA
// recordProductHandleRedirect()-helperit kutsumata (uus skript, admin, käsitsi-SQL,
// migratsioon), tekiks katkine URL (/toode/{vana} → 404). Öine kontroll võrdleb
// tänast handle-seisu eilse snapshot'iga → iga triiv, millel puudub redirect, saab
// turvavõrk-redirecti + Telegram.
//
// computeHandleDrift = PÕHIOTSUS: milliste vana→uus paaride jaoks on redirect vaja.

/**
 * @param {object} args
 * @param {Map<string,string>} args.prev        eilne snapshot: product_id → handle
 * @param {Map<string,string>} args.curr        tänane seis: product_id → handle (ainult elus tooted)
 * @param {Set<string>} args.liveHandles        KÕIK praegu elus handle'id (curr väärtused) — kiir-lookup
 * @param {Map<string,string>} args.redirects   olemasolev product_handle_redirect: from_handle → to_handle
 * @returns {{drifts: Array<{id:string,from:string,to:string}>, skippedLiveReuse: Array<{id:string,from:string,to:string}>}}
 *   drifts            = vana→uus, mille jaoks tuleb redirect LISADA (puudub või osutab valele sihile)
 *   skippedLiveReuse  = vana handle on EDASI elus (teine toode kasutab) → URL kehtib → EI redirecti
 */
export function computeHandleDrift({ prev, curr, liveHandles, redirects } = {}) {
  const drifts = [];
  const skippedLiveReuse = [];
  for (const [id, newHandle] of curr) {
    const oldHandle = prev.get(id);
    if (oldHandle === undefined) continue;        // uus toode (polnud eile) → pole handle-MUUTUS
    if (oldHandle === newHandle) continue;        // muutumatu
    // Vana handle endiselt elus (mõni toode kasutab seda handle'it praegu)?
    // → vana URL serveerib ikka toodet → redirect EI ole vajalik (nagu zombie-leid: jagatud handle).
    if (liveHandles.has(oldHandle)) { skippedLiveReuse.push({ id, from: oldHandle, to: newHandle }); continue; }
    // Juba olemas õige redirect vana→uus? → vahele (idempotentne).
    const existing = redirects.get(oldHandle);
    if (existing === newHandle) continue;
    // Puudub VÕI osutab vanale sihile → lisa/paranda (helperi upsert collapse'ib ahelad).
    drifts.push({ id, from: oldHandle, to: newHandle });
  }
  return { drifts, skippedLiveReuse };
}
