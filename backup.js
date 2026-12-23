// node backup.js  -> consistent copy of the database into ./backups (run daily via cron, then copy off-server)
const db = require('./lib/db'); const fs = require('fs');
fs.mkdirSync('backups', { recursive: true });
const f = `backups/leadpilot-${new Date().toISOString().slice(0, 10)}.db`;
db.backup(f).then(() => { console.log('Backup written:', f); process.exit(); });
