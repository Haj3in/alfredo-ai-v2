const SSL_QUERY_PARAMETERS = ['sslmode', 'sslrootcert', 'sslcert', 'sslkey', 'ssl'];

/**
 * Build a node-postgres config without SSL URL parameters.
 *
 * pg-connection-string gives SSL URL parameters precedence over the separate
 * ssl object. Altare injects ?sslmode=require, which otherwise replaces
 * ssl: { rejectUnauthorized: false } and causes DEPTH_ZERO_SELF_SIGNED_CERT.
 *
 * Altare documents TLS with certificate verification disabled as its basic
 * Node.js connection option. For strict verification, supply DATABASE_CA_CERT
 * (the downloaded database certificate/CA in PEM format).
 */
export function buildDatabaseConnectionConfig({
  connectionString,
  sslMode = '',
  caCertificate = ''
}) {
  if (!connectionString) throw new Error('DATABASE_URL is required');

  let url;
  try {
    url = new URL(connectionString);
  } catch {
    throw new Error('DATABASE_URL must be a valid PostgreSQL connection URL');
  }

  if (!['postgres:', 'postgresql:'].includes(url.protocol)) {
    throw new Error('DATABASE_URL must use postgres:// or postgresql://');
  }

  const mode = String(sslMode || url.searchParams.get('sslmode') || '').trim().toLowerCase();
  const tlsEnabled = Boolean(mode) && mode !== 'disable';
  const ca = String(caCertificate || '').replace(/\\n/g, '\n').trim();

  if (['verify-ca', 'verify-full'].includes(mode) && !ca) {
    throw new Error('DATABASE_CA_CERT is required when PostgreSQL SSL mode is ' + mode);
  }

  // Remove options that would replace the explicit TLS object during parsing.
  for (const parameter of SSL_QUERY_PARAMETERS) {
    url.searchParams.delete(parameter);
  }

  return {
    connectionString: url.toString(),
    ssl: !tlsEnabled
      ? false
      : ca
        ? { ca, rejectUnauthorized: true }
        : { rejectUnauthorized: false }
  };
}
