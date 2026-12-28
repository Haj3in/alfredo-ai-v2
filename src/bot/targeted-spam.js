import { pool, withTransaction } from '../database/pool.js';
import { createHash } from 'node:crypto';
import { advanceTargetedState, advanceRepeatWindow, repeatFingerprintText, startConversationMute, CONVERSATION_THRESHOLD } from './targeted-spam-policy.js';
export { isTargetedInsult, isArgumentBait } from './targeted-spam-policy.js';

export async function checkTargetedSpam({
  chatId,
  userId,
  targeted,
  repeatText = null,
  warningsEnabled = true,
  autoMuteEnabled = true
}) {
  const repeatValue = repeatFingerprintText(repeatText);
  const repeatHash = repeatValue ? createHash('sha256').update(repeatValue).digest('hex') : null;
  if (!targeted && repeatText === null) {
    if (!autoMuteEnabled) return { action: 'allow' };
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
    const previous = result.rows[0];
    if (autoMuteEnabled && previous.muted_until && new Date(previous.muted_until).getTime() > Date.now()) {
      return { action: 'silent' };
    }
    const repeat = advanceRepeatWindow(previous, repeatHash);
    let decision;
    if (repeat.repeat_count >= CONVERSATION_THRESHOLD) {
      if (autoMuteEnabled) {
        decision = startConversationMute(previous);
      } else if (warningsEnabled && !previous.warned) {
        decision = { action: 'warn', state: { ...previous, warned: true } };
      } else {
        decision = { action: 'allow', state: previous };
      }
    } else {
      decision = advanceTargetedState(previous, Boolean(targeted), new Date(), {
        autoMuteEnabled,
        warningsEnabled
      });
    }
    if (decision.state && decision.action !== 'silent') {
      const s = decision.state;
      await client.query(
        `UPDATE targeted_conversation_mutes SET window_started_at=$3,last_targeted_at=$4,targeted_count=$5,
         warned=$6,mute_level=$7,last_mute_at=$8,muted_until=$9 WHERE chat_id=$1 AND user_id=$2`,
        [chatId, userId, s.window_started_at, s.last_targeted_at, s.targeted_count,
          s.warned, s.mute_level, s.last_mute_at, s.muted_until]
      );
    }
    const nextRepeat = decision.action === 'mute' ? { repeat_hash: null, repeat_count: 0, repeat_started_at: null } : repeat;
    await client.query(
      'UPDATE targeted_conversation_mutes SET repeat_hash=$3,repeat_count=$4,repeat_started_at=$5 WHERE chat_id=$1 AND user_id=$2',
      [chatId, userId, nextRepeat.repeat_hash, nextRepeat.repeat_count, nextRepeat.repeat_started_at]
    );
    return { action: decision.action, minutes: decision.minutes };
  });
}
