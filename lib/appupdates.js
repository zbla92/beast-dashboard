'use strict';
const fs = require('fs');
const crypto = require('crypto');
const zlib = require('zlib');

const MAX_PACK = 30e6, MAX_FILES = 80e6;
const FETCH_TIMEOUT = 120e3, RETRY = 10 * 60e3;

const sha256 = data => crypto.createHash('sha256').update(data).digest('hex');

const download = async url => {
  const res = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT), headers: { 'user-agent': 'beast-dash' } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  if (Number(res.headers.get('content-length')) > MAX_PACK) throw new Error('the file is too big');
  return Buffer.from(await res.arrayBuffer());
};

function createAppUpdates({ pointer, file, fetchPack = download }) {
  const named = fs.existsSync(pointer) ? JSON.parse(fs.readFileSync(pointer, 'utf8')) : null;
  let files = new Map();

  function open(pack, wanted) {
    if (sha256(pack) !== wanted) throw new Error('the file does not match its sha256');
    const packed = JSON.parse(zlib.gunzipSync(pack, { maxOutputLength: MAX_FILES }));
    files = new Map(Object.entries(packed.files).map(([name, data]) => [name, Buffer.from(data, 'base64')]));
  }

  async function load() {
    if (!named?.url) return;
    const { url, sha256: wanted } = named;
    try { return open(fs.readFileSync(file), wanted); } catch {}
    const pack = await fetchPack(url);
    open(pack, wanted);
    const tmp = `${file}.tmp-${process.pid}`;
    fs.writeFileSync(tmp, pack, { mode: 0o600 });
    fs.renameSync(tmp, file);
  }

  const versions = () => named?.stores ? { build: named.build, stores: named.stores } : null;

  function find(parts) {
    const name = parts.join('/');
    const body = files.get(name);
    return body ? { body, type: name.endsWith('.json') ? 'application/json' : 'application/octet-stream' } : null;
  }

  function watch() {
    load().catch(e => {
      console.error('phone app update:', e.message);
      setTimeout(watch, RETRY).unref();
    });
  }

  return { versions, find, load, watch };
}

module.exports = { createAppUpdates };
