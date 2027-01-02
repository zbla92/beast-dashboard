'use strict';
const SITE = 'https://beastcode.farmablaz.com';
const TIMEOUT = 10e3, DAYS = 30;

const dayOf = time => new Date(time).toISOString().slice(0, 10);
const mondayOf = day => dayOf(Date.parse(day) - (new Date(day).getUTCDay() + 6) % 7 * 864e5);

const request = (path, opts) => fetch(SITE + path, { redirect: 'error', signal: AbortSignal.timeout(TIMEOUT), ...opts, headers: { 'content-type': 'application/json', 'user-agent': 'beast-dash' } });
const post = async body => (await request('/ping', { method: 'POST', body: JSON.stringify(body) })).ok;
const fetchTotals = async () => { const res = await request('/counts'); return res.ok ? res.json() : null; };

function totalsOf(counts, today) {
  if (!counts?.days || !counts.weeks || !counts.months) return null;
  const n = (group, key) => Number.isSafeInteger(group[key]) && group[key] > 0 ? group[key] : 0;
  const days = Array.from({ length: DAYS }, (_, i) => dayOf(Date.parse(today) - (DAYS - 1 - i) * 864e5)).map(day => ({ day, n: n(counts.days, day) }));
  return { today: days.at(-1).n, week: n(counts.weeks, mondayOf(today)), month: n(counts.months, today.slice(0, 7)), days };
}

function create({ version, settings, onChange = () => {}, send = post, totals = fetchTotals, platform = process.platform }) {
  let shown = null;
  const on = () => settings.get().dashUpdate !== false && settings.get().countInstall !== false;

  async function count(today) {
    const { countedOn } = settings.get();
    if (countedOn === today) return;
    const ok = await send({
      version: version(), os: platform === 'darwin' ? 'mac' : 'linux', first: !countedOn,
      week: !countedOn || mondayOf(countedOn) !== mondayOf(today), month: !countedOn || countedOn.slice(0, 7) !== today.slice(0, 7),
    });
    if (ok) settings.update({ countedOn: today });
  }

  async function tick() {
    if (!on()) return;
    const today = dayOf(Date.now());
    await count(today);
    const next = totalsOf(await totals(), today);
    if (!next) return;
    shown = next;
    onChange();
  }

  return { tick, status: () => on() ? shown : null };
}

module.exports = { create };
