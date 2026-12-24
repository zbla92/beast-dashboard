'use strict';
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const FILE = path.join(__dirname, '..', 'state', 'local-token');
const SHAPE = /^[A-Za-z0-9_-]{43}$/;

function read(file = FILE) {
  try { const t = fs.readFileSync(file, 'utf8').trim(); return SHAPE.test(t) ? t : null; } catch { return null; }
}

function ownerOf(table, port) {
  const at = '0100007F:' + Number(port).toString(16).toUpperCase().padStart(4, '0');
  const row = table.split('\n').map(l => l.trim().split(/\s+/)).find(c => c[1] === at && c[3] === '0A');
  return row ? Number(row[7]) : null;
}
function ours(port) {
  const uid = process.getuid();
  if (process.platform === 'darwin') return spawnSync('/usr/sbin/lsof', ['-nP', '-a', '-u', String(uid), `-iTCP@127.0.0.1:${port}`, '-sTCP:LISTEN', '-t']).status === 0;
  try { return ownerOf(fs.readFileSync('/proc/net/tcp', 'utf8'), port) === uid; } catch { return false; }
}

function headers(port) { const t = read(); return t && ours(port) ? { authorization: `Bearer ${t}` } : {}; }

module.exports = { FILE, SHAPE, read, ownerOf, headers };
