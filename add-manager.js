const Database = require('better-sqlite3');
const db = new Database('d:\\\\Downloads\\\\leadpilot\\\\data\\\\leadpilot.db');

db.prepare(
  `INSERT INTO users (agency_id, name, email, password_hash, role, active) VALUES (1, 'Manager Maya', 'manager@leadpilot.local', 'hashed_password', 'manager', 1)`
).run();

console.log('Manager inserted');
process.exit(0);