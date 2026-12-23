const crypto = require('crypto');
const db = require('./lib/db');
const U = require('./lib/util');

// Delete existing super admin (if any)
db.prepare('DELETE FROM super_admins').run();

// Insert new super admin with provided email and hashed password
const email = 'deepkhatri050@gmail.com';
const password = 'qwertyuiop123456789';
const pw = password; // plain password for hashing (we already have hash from earlier, but we'll hash anew for consistency)
const salt = crypto.randomBytes(16); // need crypto import
const h = crypto.scryptSync(pw, salt, 64);
const passwordHash = salt.toString('hex') + ':' + h.toString('hex');

db.prepare('INSERT INTO super_admins(email, password_hash) VALUES(?,?)').run(email, passwordHash);

console.log('Super admin inserted – email:', email, 'hash:', passwordHash);