const Database = require('better-sqlite3');
const path = require('path');
const file = 'd:\\\\Downloads\\\\leadpilot\\\\data\\\\leadpilot.db';

// Insert a manager user for the demo agency
db.prepare(
  `INSERT INTO users (agency_id, name, email, password_hash, role, active) VALUES (1, 'Manager Maya', 'manager@leadpilot.local', 'hashed_password', 'manager', 1)`
).run();

console.log('=== newly inserted manager ===');
console.log(db.prepare('SELECT * FROM users WHERE role = "manager"').all());
const db = new Database(file);

console.log('=== plans ===');
db.prepare('SELECT * FROM plans').all().forEach(p => console.log(p));

console.log('=== agencies ===');
db.prepare('SELECT * FROM agencies').all().forEach(a => console.log(a));

console.log('=== users ===');
db.prepare('SELECT * FROM users').all().forEach(u => console.log(u));

console.log('=== leads ===');
db.prepare('SELECT * FROM leads').all().forEach(l => console.log(l));