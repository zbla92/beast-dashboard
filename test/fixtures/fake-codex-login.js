#!/usr/bin/env node
'use strict';
const fs = require('fs');
const path = require('path');

const marker = path.join(process.env.CODEX_HOME, 'signed-in');
const [cmd, sub] = process.argv.slice(2);

if (cmd === 'login' && sub === '--device-auth') {
  fs.mkdirSync(process.env.CODEX_HOME, { recursive: true });
  fs.writeFileSync(path.join(process.env.CODEX_HOME, 'login.pid'), String(process.pid));
  process.stdout.write('\x1b[1mFollow these steps to sign in with ChatGPT using device code authorization:\x1b[0m\r\n\r\n1. Open this link in your browser and sign in to your account\r\n   \x1b[94mhttps://auth.openai.com/codex/device\x1b[0m\r\n\r\n2. Enter this one-time code \x1b[90m(expires in 15 minutes)\x1b[0m\r\n   \x1b[94mABCD-12345\x1b[0m\r\n');
  setTimeout(() => {
    if (process.env.FAKE_CODEX_LOGIN_FAIL) { process.stdout.write('Error logging in with device code: access_denied\r\n'); process.exit(1); }
    fs.writeFileSync(marker, '');
    process.stdout.write('Successfully logged in\r\n');
    process.exit(0);
  }, +process.env.FAKE_CODEX_LOGIN_MS || 400);
} else if (cmd === 'app-server') {
  let buf = '';
  const reply = (id, result) => process.stdout.write(JSON.stringify({ id, result }) + '\n');
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', d => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const msg = JSON.parse(buf.slice(0, i));
      buf = buf.slice(i + 1);
      if (msg.method === 'initialize') reply(msg.id, { userAgent: 'fake/0.164.0' });
      if (msg.method === 'account/read') reply(msg.id, { account: fs.existsSync(marker) ? { type: 'chatgpt', email: 'user@example.com', planType: 'plus' } : null });
    }
  });
  process.stdin.on('end', () => process.exit(0));
}
