import pg from 'pg';
import { env } from '../config/env.js';
import { buildDatabaseConnectionConfig } from './connection-config.js';

const { Pool } = pg;
const poolMax = Math.max(2, Math.min(20, Number.parseInt(process.env.DB_POOL_MAX || '8', 10) || 8));

const databaseConnection = buildDatabaseConnectionConfig({
  connectionString: env.databaseUrl,
  sslMode: process.env.PGSSLMODE || (process.env.DATABASE_SSL === 'true' ? 'require' : ''),
  caCertificate: process.env.DATABASE_CA_CERT || ''
});

export const pool = new Pool({
  ...databaseConnection,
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
