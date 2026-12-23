const crypto = require('crypto');
const pw = 'qwertyuiop123456789';
const salt = crypto.randomBytes(16);
const h = crypto.scryptSync(pw, salt, 64);
const stored = salt.toString('hex') + ':' + h.toString('hex');
console.log(stored);