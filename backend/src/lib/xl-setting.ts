/**
 * xl-setting — jagatud seadete SSoT (HARD #5: üks moodul, mitu kutsujat; HARD #6:
 * nähtavus + tagasipööratavus). Loeb/kirjutab `xl_setting` + `xl_setting_history`
 * (migratsioon 027). Väärtused EI ole saladused (HARD #11 ei kehti — äriparameetrid).
 *
 * Kutsujad (praegu):
 *   - jobs/dispatch-reminder.ts        key='dispatch_reminder_days' (Moodul 2)
 *   - api/admin/xl-pro-discount        key='pro_discount:<tarnija>' (Moodul 4)
 *
 * setSetting = ATOMAARNE (üks txn): UPDATE/INSERT xl_setting + INSERT xl_setting_history.
 * Nii EI lahkne praegune väärtus ja ajalugu kunagi (ajaloo-rida sünnib samas txn-is).
 *
 * pg Client antakse SISSE (kutsuja omab ühenduse elutsüklit) — nii töötab nii lühi-
 * txn job (makePgClient) kui admin-route (withPg). Ei ava oma ühendust.
 */
import type { Client } from "pg"

export interface SettingHistoryRow {
  id: string
  key: string
  old_value: string | null
  new_value: string
  changed_at: string
  changed_by: string | null
  reason: string | null
}

/** Praegune väärtus (string) või null kui key puudub. */
export async function getSetting(pg: Client, key: string): Promise<string | null> {
  const { rows } = await pg.query<{ value_text: string }>(
    `SELECT value_text FROM xl_setting WHERE key = $1`,
    [key]
  )
  return rows[0]?.value_text ?? null
}

/**
 * Seadista väärtus ATOMAARSELT + logi muudatus. Tagastab { old, value, changed }.
 * changed=false kui uus väärtus == vana (siis EI kirjutata ajalukku — ei täida logi müraga).
 */
export async function setSetting(
  pg: Client,
  key: string,
  value: string,
  opts: { changedBy?: string | null; reason?: string | null } = {}
): Promise<{ old: string | null; value: string; changed: boolean }> {
  const changedBy = opts.changedBy ?? null
  const reason = opts.reason ?? null
  await pg.query("BEGIN")
  try {
    const prev = await pg.query<{ value_text: string }>(
      `SELECT value_text FROM xl_setting WHERE key = $1 FOR UPDATE`,
      [key]
    )
    const old = prev.rows[0]?.value_text ?? null
    if (old === value) {
      await pg.query("COMMIT")
      return { old, value, changed: false }
    }
    await pg.query(
      `INSERT INTO xl_setting (key, value_text, updated_at, updated_by)
         VALUES ($1, $2, now(), $3)
       ON CONFLICT (key) DO UPDATE
         SET value_text = EXCLUDED.value_text,
             updated_at = now(),
             updated_by = EXCLUDED.updated_by`,
      [key, value, changedBy]
    )
    await pg.query(
      `INSERT INTO xl_setting_history (key, old_value, new_value, changed_by, reason)
         VALUES ($1, $2, $3, $4, $5)`,
      [key, old, value, changedBy, reason]
    )
    await pg.query("COMMIT")
    return { old, value, changed: true }
  } catch (err) {
    await pg.query("ROLLBACK")
    throw err
  }
}

/** Key muudatuste ajalugu (uusim ees), max `limit`. */
export async function listHistory(
  pg: Client,
  key: string,
  limit = 50
): Promise<SettingHistoryRow[]> {
  const { rows } = await pg.query<SettingHistoryRow>(
    `SELECT id::text, key, old_value, new_value, changed_at, changed_by, reason
       FROM xl_setting_history
      WHERE key = $1
      ORDER BY changed_at DESC
      LIMIT $2`,
    [key, Math.min(Math.max(1, limit), 500)]
  )
  return rows
}
