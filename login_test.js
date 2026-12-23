const http = require('http');
const data = JSON.stringify({ email: 'deepkhatri050@gmail.com', password: 'qwertyuiop123456789' });
const options = {
  hostname: 'localhost',
  port: 3000,
  path: '/super/login',
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    'Content-Length': data.length
  }
};
const req = http.request(options, (res) => {
  let body = '';
  res.on('data', chunk => body += chunk);
  res.on('end', () => {
    console.log('Status:', res.statusCode);
    console.log('Body:', body);
  });
});
req.on('error', e => console.error(e));
req.write(data);
req.end();