import { pool, withTransaction } from '../database/pool.js';
import { encryptSecret, decryptSecret } from './crypto.js';

import { isPlausibleApiKey } from './key-input.js';
export { isPlausibleApiKey, isBareGeminiApiKeyMessage } from './key-input.js';

export async function storeCredential({ ownerType, ownerId, provider = 'gemini', key, label = 'API key', projectRef = null, model = null, encryptionKey }) {
  if (!['system', 'user', 'group'].includes(ownerType)) throw new Error('Invalid API key owner scope');
  if (provider !== 'gemini') throw new Error('Unsupported provider');
  const normalizedKey = String(key || '').trim();
  if (!isPlausibleApiKey(normalizedKey)) throw new Error('API key format is invalid');
  // Personal keys need no project ID; shared/group capacity still does.
  const needsProject = ownerType !== 'user';
  if ((needsProject || projectRef) && !/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(String(projectRef || ''))) throw new Error('Gemini keys require a valid 6–30 character Google project ID');
  const ciphertext = encryptSecret(normalizedKey, encryptionKey);
  return withTransaction(async (client) => {
    const lockKey = `api-credentials:${ownerType}:${ownerId}:${provider}`;
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [lockKey]);
    const count = await client.query(
      'SELECT count(*)::int AS n FROM api_credentials WHERE owner_type=$1 AND owner_id=$2 AND provider=$3',
      [ownerType, String(ownerId), provider]
    );
    const maxKeys = ownerType === 'system' ? 100 : 5;
    if (Number(count.rows[0]?.n || 0) >= maxKeys) throw new Error(`برای این محدوده حداکثر ${maxKeys} کلید ${provider} مجاز است؛ ابتدا یکی را حذف کن.`);
    const result = await client.query(
      `INSERT INTO api_credentials(owner_type,owner_id,provider,label,project_ref,model,encrypted_secret)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id, owner_type, owner_id, provider, label, project_ref, model, status, created_at`,
      [ownerType, String(ownerId), provider, label.slice(0, 80), projectRef, model, ciphertext]
    );
    return result.rows[0];
  });
}

export async function listCredentials({ ownerType, ownerId, provider = null }) {
  const params = [ownerType, String(ownerId)];
  const providerClause = provider ? ` AND provider=$${params.push(provider)}` : '';
  const result = await pool.query(
    `SELECT id, owner_type, owner_id, provider, label, project_ref, model, status, cooldown_until, last_used_at, failure_count, created_at, is_shared
     FROM api_credentials WHERE owner_type=$1 AND owner_id=$2${providerClause} ORDER BY created_at ASC`, params
  );
  return result.rows;
}

export async function removeCredential({ id, ownerType, ownerId }) {
  const result = await pool.query(
    'DELETE FROM api_credentials WHERE id=$1 AND owner_type=$2 AND owner_id=$3',
    [id, ownerType, String(ownerId)]
  );
  return result.rowCount;
}

export async function getAvailableCredentials({ ownerType, ownerId, provider }) {
  const result = await pool.query(
    `SELECT id, owner_type, owner_id, provider, label, project_ref, model, encrypted_secret
     FROM api_credentials WHERE owner_type=$1 AND owner_id=$2 AND provider=$3
       AND (status='active' OR (status='cooldown' AND cooldown_until <= now()))
     ORDER BY last_used_at NULLS FIRST, created_at ASC`,
    [ownerType, String(ownerId), provider]
  );
  return result.rows;
}

export function revealCredential(row, encryptionKey) {
  return decryptSecret(row.encrypted_secret, encryptionKey);
}

export async function markCredentialSuccess(id) {
  await pool.query(
    `UPDATE api_credentials SET last_used_at=now(), failure_count=0,
      status='active', cooldown_until=NULL, updated_at=now() WHERE id=$1 AND status NOT IN ('disabled','invalid')`, [id]
  );
}

export async function markCredentialFailure(row, error) {
  const status = Number(error?.status || 0);
  if (status === 401) {
    await pool.query(`UPDATE api_credentials SET status='invalid', failure_count=failure_count+1, updated_at=now() WHERE id=$1 AND status<>'disabled'`, [row.id]);
    return;
  }
  if (status === 403) {
    const until = new Date(Date.now() + 60 * 60 * 1000);
    if (row.provider === 'gemini' && row.project_ref) {
      await pool.query(
        `UPDATE api_credentials SET status='cooldown',cooldown_until=$2,
         failure_count=failure_count+1,updated_at=now()
         WHERE provider='gemini' AND project_ref=$1 AND status NOT IN ('invalid','disabled')`,
        [row.project_ref, until]
      );
    } else {
      await pool.query(
        `UPDATE api_credentials SET status='cooldown',cooldown_until=$2,
         failure_count=failure_count+1,updated_at=now()
         WHERE id=$1 AND status NOT IN ('invalid','disabled')`,
        [row.id, until]
      );
    }
    return;
  }
  if (status === 429) {
    const seconds = Math.min(24 * 60 * 60, Math.max(60, Number(error.retryAfterSeconds) || 60 * 15));
    const until = new Date(Date.now() + seconds * 1000);
    if (row.provider === 'gemini' && row.project_ref) {
      await pool.query(
        `UPDATE api_credentials SET status='cooldown', cooldown_until=$2,
         failure_count=failure_count+1, updated_at=now()
         WHERE provider='gemini' AND project_ref=$1 AND status NOT IN ('invalid','disabled')`,
        [row.project_ref, until]
      );
    } else {
      await pool.query(
        `UPDATE api_credentials SET status='cooldown', cooldown_until=$2,
         failure_count=failure_count+1, updated_at=now() WHERE id=$1 AND status NOT IN ('invalid','disabled')`, [row.id, until]
      );
    }
    return;
  }
  if ([502, 503, 504].includes(status) || error?.code === 'TIMEOUT' || status === 0) {
    await pool.query(`UPDATE api_credentials SET status='cooldown', cooldown_until=now()+interval '30 seconds', failure_count=failure_count+1, updated_at=now() WHERE id=$1 AND status NOT IN ('invalid','disabled')`, [row.id]);
    return;
  }
  await pool.query(`UPDATE api_credentials SET failure_count=failure_count+1, updated_at=now() WHERE id=$1`, [row.id]);
}
