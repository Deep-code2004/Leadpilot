const Database = require('better-sqlite3');
const db = new Database('d:\\\\Downloads\\\\leadpilot\\\\data\\\\leadpilot.db');
const rows = db.prepare('SELECT * FROM super_admins').all();
console.log('Super admins:', rows);
process.exit(0);