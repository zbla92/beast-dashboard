'use strict';
FEAT.native = (() => {
  const inApp = /BeastDashApp\/[\w.-]+$/.test(navigator.userAgent);

  window.BD_NATIVE_OPEN = url => {
    if (typeof url !== 'string') return;
    let u; try { u = new URL(url, location.origin); } catch { return; }
    if (u.origin !== location.origin) return;
    const bc = new BroadcastChannel('bd-nav'); bc.postMessage({ open: u.href }); bc.close();
  };

  const pushRow = row => inApp ? row('Push', 'the iPhone app handles notifications, not the browser · the server needs an Apple push key first, see docs/guide/access.md', null) : null;

  return { inApp, pushRow };
})();
