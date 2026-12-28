import { pool, withTransaction } from '../database/pool.js';
import { conversationScope } from './scopes.js';
import { groundedMemoryUpdates, normalizeEvidence } from './learned-facts.js';
import { withPrivateGrant } from '../private-mode/service.js';
export { conversationScope } from './scopes.js';

// Private Mode writes require the grant they were authorized under and fail
// without one; public and group writes are unchanged.
const write = (profile, userId, grant, operation) => (profile === 'private'
  ? withPrivateGrant(userId, grant, operation)
  : operation(pool));

export async function getMemoryContext(chat, userId, profile, grant) {
  if (profile === 'private') {
    return withPrivateGrant(userId, grant, (db) => readMemoryContext(db, chat, userId, profile));
  }
  return readMemoryContext(pool, chat, userId, profile);
}

async function readMemoryContext(db, chat, userId, profile) {
  const scope = conversationScope(chat, userId, profile);
  const isPrivate = scope.type !== 'group';
  const [summary, turns, memories] = await Promise.all([
    db.query('SELECT summary FROM conversation_summaries WHERE scope_type=$1 AND scope_id=$2', [scope.type, scope.id]),
    db.query(`SELECT c.role,c.content,CASE WHEN c.role='user' AND $1='group' THEN COALESCE(NULLIF(u.first_name,''), 'عضو') ELSE NULL END AS speaker_name
       FROM conversations c LEFT JOIN users u ON u.telegram_id=c.user_id
       WHERE c.scope_type=$1 AND c.scope_id=$2 ORDER BY c.created_at DESC,c.id DESC LIMIT 12`, [scope.type, scope.id]),
    db.query(`SELECT category, content FROM memories WHERE scope_type=$1 AND scope_id=$2 ORDER BY CASE category WHEN 'context' THEN 0 WHEN 'group_fact' THEN 0 WHEN 'project' THEN 1 WHEN 'preference' THEN 2 WHEN 'interest' THEN 3 ELSE 4 END, updated_at DESC LIMIT 12`, [scope.type, scope.id])
  ]);
  const memoryText = memories.rows.map((row) => `- [${row.category}] ${row.content}`).join('\n');
  return {
    scope,
    summary: summary.rows[0]?.summary || '',
    turns: turns.rows.reverse(),
    memories: memoryText,
    privateMemoryOnly: isPrivate
  };
}

export async function saveConversationTurn(chat, userId, userText, answer, profile, grant) {
  return write(profile, userId, grant, (db) => insertConversationTurn(db, chat, userId, userText, answer, profile));
}

async function insertConversationTurn(db, chat, userId, userText, answer, profile) {
  const scope = conversationScope(chat, userId, profile);
  await db.query(
    `INSERT INTO conversations(scope_type, scope_id, user_id, role, content)
     VALUES ($1,$2,$3,'user',$4),($1,$2,$3,'assistant',$5)`,
    [scope.type, scope.id, userId, String(userText).slice(0, 6000), String(answer).slice(0, 6000)]
  );
  const count = await db.query('SELECT count(*)::int AS n FROM conversations WHERE scope_type=$1 AND scope_id=$2', [scope.type, scope.id]);
  if (count.rows[0].n > 30) {
    const old = await db.query(
      `SELECT c.id,c.role,c.content,CASE WHEN c.role='user' AND $1='group' THEN COALESCE(NULLIF(u.first_name,''), 'عضو') ELSE NULL END AS speaker_name
       FROM conversations c LEFT JOIN users u ON u.telegram_id=c.user_id
       WHERE c.scope_type=$1 AND c.scope_id=$2 ORDER BY c.id ASC LIMIT $3`, [scope.type, scope.id, count.rows[0].n - 12]
    );
    const previous = await db.query('SELECT summary FROM conversation_summaries WHERE scope_type=$1 AND scope_id=$2', [scope.type, scope.id]);
    const fragments = old.rows.map((row) => {
      const compact = String(row.content || '').replace(/\s+/g, ' ').trim();
      const speaker = row.role === 'user' ? (row.speaker_name || 'کاربر') : 'Alfredo';
      return `${speaker}: ${compact.slice(0, 260)}`;
    });
    const combined = [previous.rows[0]?.summary || '', ...fragments].filter(Boolean).join('\n');
    const summary = combined.slice(-1800);
    const throughId = old.rows.at(-1)?.id;
    if (throughId) {
      await db.query(
        `INSERT INTO conversation_summaries(scope_type,scope_id,summary,through_id)
         VALUES($1,$2,$3,$4)
         ON CONFLICT(scope_type,scope_id) DO UPDATE SET summary=EXCLUDED.summary,through_id=EXCLUDED.through_id,updated_at=now()`,
        [scope.type, scope.id, summary, throughId]
      );
      await db.query('DELETE FROM conversations WHERE scope_type=$1 AND scope_id=$2 AND id <= $3', [scope.type, scope.id, throughId]);
    }
  }
}

export async function saveMemory({ chat, userId, category = 'context', content, profile, grant }) {
  return write(profile, userId, grant, (db) => insertMemory(db, { chat, userId, category, content, profile }));
}

async function insertMemory(db, { chat, userId, category, content, profile }) {
  const text = String(content || '').trim().slice(0, 500);
  if (!text) throw new Error('Memory text is empty');
  const isPrivate = chat.type === 'private';
  const scope = conversationScope(chat, userId, profile);
  const allowed = isPrivate
    ? ['preference', 'interest', 'project', 'context', 'nickname']
    : ['group_fact', 'context', 'nickname'];
  const safeCategory = allowed.includes(category) ? category : (isPrivate ? 'context' : 'group_fact');
  const sensitive = /(password|token|api[_ -]?key|secret|private key|رمز عبور|پسورد|کلمه عبور|شماره کارت|cvv|کد ملی|اطلاعات پزشکی|داروهای? مصرفی|نشانی دقیق|آدرس دقیق|شماره تلفن|شماره موبایل|\b[0-9]{16}\b)/i;
  if (sensitive.test(text)) throw new Error('این نوع اطلاعات برای حافظه قابل ذخیره نیست.');
  const duplicate = await db.query(`SELECT id FROM memories WHERE scope_type=$1 AND scope_id=$2 AND lower(content)=lower($3) LIMIT 1`, [scope.type, scope.id, text]);
  if (duplicate.rowCount) return duplicate.rows[0].id;
  const ownerUserId = isPrivate ? userId : null;
  const result = await db.query(
    `INSERT INTO memories(scope_type, scope_id, owner_user_id, category, content)
     VALUES ($1,$2,$3,$4,$5) RETURNING id`,
    [scope.type, scope.id, ownerUserId, safeCategory, text]
  );
  await db.query(`DELETE FROM memories WHERE id IN (SELECT id FROM memories WHERE scope_type=$1 AND scope_id=$2 ORDER BY updated_at DESC,id DESC OFFSET 20)`, [scope.type, scope.id]);
  return result.rows[0].id;
}

export async function listMemories(chat, userId, profile, grant, db = pool) {
  if (profile === 'private') return withPrivateGrant(userId, grant, (client) => readMemories(client, chat, userId, profile));
  return readMemories(db, chat, userId, profile);
}

async function readMemories(db, chat, userId, profile) {
  const scope = conversationScope(chat, userId, profile);
  const result = await db.query(
    `SELECT id, category, content, created_at FROM memories
     WHERE scope_type=$1 AND scope_id=$2 ORDER BY CASE category WHEN 'context' THEN 0 WHEN 'group_fact' THEN 0 WHEN 'project' THEN 1 WHEN 'preference' THEN 2 WHEN 'interest' THEN 3 ELSE 4 END, updated_at DESC LIMIT 30`,
    [scope.type, scope.id]
  );
  return result.rows;
}

export async function saveLearnedMemories({ chat, userId, userText, updates, profile, grant }) {
  if (chat?.type !== 'private') return 0;
  const candidates = groundedMemoryUpdates(updates, userText);
  if (!candidates.length) return 0;
  return write(profile, userId, grant, (db) => insertLearned(db, { chat, userId, candidates, profile }));
}

async function insertLearned(db, { chat, userId, candidates, profile }) {
  const existing = new Set((await readMemories(chat, userId, profile, db)).map(row => normalizeEvidence(row.content)));
  let saved = 0;
  for (const candidate of candidates) {
    const key = normalizeEvidence(candidate.content);
    if (existing.has(key)) continue;
    await insertMemory(db, { chat, userId, profile, category: candidate.category, content: candidate.content });
    existing.add(key);
    saved += 1;
  }
  return saved;
}

export async function forgetMemory(chat, userId, id = null, profile, grant) {
  return write(profile, userId, grant, (db) => deleteMemories(db, chat, userId, id, profile));
}

async function deleteMemories(db, chat, userId, id, profile) {
  const scope = conversationScope(chat, userId, profile);
  if (id) {
    const result = await db.query('DELETE FROM memories WHERE id=$1 AND scope_type=$2 AND scope_id=$3', [id, scope.type, scope.id]);
    return result.rowCount;
  }
  const result = await db.query('DELETE FROM memories WHERE scope_type=$1 AND scope_id=$2', [scope.type, scope.id]);
  return result.rowCount;
}

export async function clearConversationHistory(chat, userId, profile, grant) {
  const scope = conversationScope(chat, userId, profile);
  const remove = async (db) => {
    await db.query('DELETE FROM conversations WHERE scope_type=$1 AND scope_id=$2', [scope.type, scope.id]);
    await db.query('DELETE FROM conversation_summaries WHERE scope_type=$1 AND scope_id=$2', [scope.type, scope.id]);
  };
  await (profile === 'private' ? withPrivateGrant(userId, grant, remove) : withTransaction(remove));
  return scope;
}
