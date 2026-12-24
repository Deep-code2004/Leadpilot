const fs = require('fs');
const { parse } = require('pg-connection-string');

function postgresConfig(connectionString) {
  const uri = new URL(connectionString);
  uri.searchParams.delete('sslmode');
  const config = parse(uri.toString());
  const ssl = { ...(config.ssl || {}) };
  if (process.env.PGSSLROOTCERT) ssl.ca = fs.readFileSync(process.env.PGSSLROOTCERT, 'utf8');
  ssl.rejectUnauthorized = true;
  return { ...config, ssl, connectionTimeoutMillis: 10000 };
}

module.exports = postgresConfig;
