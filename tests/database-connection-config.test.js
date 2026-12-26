import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDatabaseConnectionConfig } from '../src/database/connection-config.js';

const baseUrl = 'postgresql://alfredo:secret@db.example:5432/alfredo';

test('Altare sslmode=require is removed from URL and TLS options are preserved', () => {
  const config = buildDatabaseConnectionConfig({
    connectionString: baseUrl + '?sslmode=require&application_name=alfredo',
    sslMode: 'require'
  });

  const parsed = new URL(config.connectionString);
  assert.equal(parsed.searchParams.has('sslmode'), false);
  assert.equal(parsed.searchParams.get('application_name'), 'alfredo');
  assert.deepEqual(config.ssl, { rejectUnauthorized: false });
});

test('URL sslmode=require enables TLS when PGSSLMODE is not separately present', () => {
  const config = buildDatabaseConnectionConfig({
    connectionString: baseUrl + '?sslmode=require'
  });

  assert.deepEqual(config.ssl, { rejectUnauthorized: false });
});

test('a supplied CA certificate enables strict certificate validation', () => {
  const ca = '-----BEGIN CERTIFICATE-----\\nexample\\n-----END CERTIFICATE-----';
  const config = buildDatabaseConnectionConfig({
    connectionString: baseUrl + '?sslmode=require',
    sslMode: 'require',
    caCertificate: ca
  });

  assert.equal(config.ssl.rejectUnauthorized, true);
  assert.equal(config.ssl.ca, ca.replace(/\\n/g, '\n'));
});

test('strict verification fails closed if no CA certificate is supplied', () => {
  assert.throws(
    () => buildDatabaseConnectionConfig({
      connectionString: baseUrl + '?sslmode=verify-full'
    }),
    /DATABASE_CA_CERT is required/
  );
});

test('sslmode=disable leaves TLS disabled', () => {
  const config = buildDatabaseConnectionConfig({
    connectionString: baseUrl + '?sslmode=disable'
  });

  assert.equal(config.ssl, false);
});

test('invalid connection URLs are rejected without exposing their contents', () => {
  assert.throws(
    () => buildDatabaseConnectionConfig({ connectionString: 'not-a-database-url' }),
    /valid PostgreSQL connection URL/
  );
});
