import { pool } from '../database/pool.js';
import { withPrivateGrant } from './service.js';

const DEFAULTS = Object.freeze({ tone_profile: 'unfiltered', tone_intensity: 5 });

/** Settings of the private profile only. Callers must have checked access. */
export async function getPrivateSettings(userId) {
  const result = await pool.query('SELECT tone_profile,tone_intensity FROM private_mode_settings WHERE user_id=$1', [String(userId)]);
  return result.rows[0] || { ...DEFAULTS };
}

export async function setPrivateTone(userId, toneProfile, grant) {
  await withPrivateGrant(userId, grant, (db) => db.query(
    `INSERT INTO private_mode_settings(user_id,tone_profile) VALUES($1,$2)
     ON CONFLICT(user_id) DO UPDATE SET tone_profile=EXCLUDED.tone_profile,updated_at=now()`,
    [String(userId), toneProfile]
  ));
}
