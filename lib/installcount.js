'use strict';
const PING = 'https://beastcode.farmablaz.com/ping';
const TIMEOUT = 10e3;

const dayOf = time => new Date(time).toISOString().slice(0, 10);
const mondayOf = day => dayOf(Date.parse(day) - (new Date(day).getUTCDay() + 6) % 7 * 864e5);

const post = async body => (await fetch(PING, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(TIMEOUT), headers: { 'content-type': 'application/json', 'user-agent': 'beast-dash' }, body: JSON.stringify(body) })).ok;

function create({ version, settings, send = post, platform = process.platform }) {
  return async function count() {
    const { dashUpdate, countInstall, countedOn } = settings.get();
    const today = dayOf(Date.now());
    if (dashUpdate === false || countInstall === false || countedOn === today) return;
    const ok = await send({
      version: version(), os: platform === 'darwin' ? 'mac' : 'linux', first: !countedOn,
      week: !countedOn || mondayOf(countedOn) !== mondayOf(today), month: !countedOn || countedOn.slice(0, 7) !== today.slice(0, 7),
    });
    if (ok) settings.update({ countedOn: today });
  };
}

module.exports = { create };
