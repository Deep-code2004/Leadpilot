// node backup.js -> consistent copy of the local SQLite database into ./backups.
require('dotenv').config({ path: '.env.local', quiet: true });
require('dotenv').config({ path: '.env', quiet: true });
const db = require('./lib/db'); const fs = require('fs');
if (db.isPostgres) {
  throw new Error('This command backs up SQLite only. Configure Supabase managed backups or point-in-time recovery for PostgreSQL.');
}
fs.mkdirSync('backups', { recursive: true });
const f = `backups/leadpilot-${new Date().toISOString().slice(0, 10)}.db`;
db.backup(f).then(() => console.log('Backup written:', f)).catch(error => {
  console.error('SQLite backup failed:', error);
  process.exitCode = 1;
});
