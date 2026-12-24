'use strict';

const GROUP_MS = 50;

function groupDeltas(write, ms = GROUP_MS) {
  let text = '', timer = null;
  const flush = () => {
    clearTimeout(timer); timer = null;
    if (!text) return;
    const all = text; text = '';
    write({ ev: 'delta', text: all });
  };
  const send = o => {
    if (o.ev !== 'delta') { flush(); write(o); return; }
    text += o.text;
    if (!timer) timer = setTimeout(flush, ms);
  };
  const stop = () => { clearTimeout(timer); timer = null; text = ''; };
  return { send, stop };
}

module.exports = { groupDeltas };
