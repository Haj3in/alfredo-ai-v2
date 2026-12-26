import pg from 'pg';
import { env } from '../config/env.js';

const { Pool } = pg;
const poolMax = Math.max(2, Math.min(20, Number.parseInt(process.env.DB_POOL_MAX || '8', 10) || 8));

export const pool = new Pool({
  connectionString: env.databaseUrl,
  // Altare's managed Postgres uses TLS. For strict certificate validation,
  // provide the database CA certificate and configure a verified SSL object.
  // The platform's documented basic connection mode is sslmode=require.
  ssl: env.databaseSsl ? { rejectUnauthorized: false } : false,
  // Keep the Free plan's 25-connection database budget available for admin/migrations.
  max: poolMax,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000,
  application_name: 'alfredo-ai-v2'
});

pool.on('error', (error) => console.error('[postgres] idle client error', error));

export async function withTransaction(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}
