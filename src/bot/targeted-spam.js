import { pool, withTransaction } from '../database/pool.js';
import { advanceTargetedState } from './targeted-spam-policy.js';
export { isTargetedInsult } from './targeted-spam-policy.js';

export async function checkTargetedSpam({ chatId, userId, targeted }) {
  if (!targeted) {
    const result = await pool.query(
      'SELECT muted_until FROM targeted_conversation_mutes WHERE chat_id=$1 AND user_id=$2 AND muted_until > now()',
      [chatId, userId]
    );
    return { action: result.rowCount ? 'silent' : 'allow' };
  }
  return withTransaction(async (client) => {
    await client.query(
      `INSERT INTO targeted_conversation_mutes(chat_id,user_id,window_started_at,last_targeted_at)
       VALUES ($1,$2,now(),now()) ON CONFLICT DO NOTHING`, [chatId, userId]
    );
    const result = await client.query(
      'SELECT * FROM targeted_conversation_mutes WHERE chat_id=$1 AND user_id=$2 FOR UPDATE', [chatId, userId]
    );
    const decision = advanceTargetedState(result.rows[0], true);
    if (decision.state && decision.action !== 'silent') {
      const s = decision.state;
      await client.query(
        `UPDATE targeted_conversation_mutes SET window_started_at=$3,last_targeted_at=$4,targeted_count=$5,
         warned=$6,mute_level=$7,last_mute_at=$8,muted_until=$9 WHERE chat_id=$1 AND user_id=$2`,
        [chatId, userId, s.window_started_at, s.last_targeted_at, s.targeted_count,
          s.warned, s.mute_level, s.last_mute_at, s.muted_until]
      );
    }
    return { action: decision.action, minutes: decision.minutes };
  });
}
