'use strict';
const KEY_SHAPES = (() => {
  const SHAPES = [
    [/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g, 'PRIVATE_KEY'],
    [/\bsk-ant-[A-Za-z0-9_-]{13,}/g, 'ANTHROPIC_API_KEY'],
    [/\b(?:sk|rk)_[A-Za-z0-9_-]{16,}/g, 'STRIPE_SECRET_KEY'],
    [/\bpk_[A-Za-z0-9_-]{16,}/g, 'STRIPE_PUBLISHABLE_KEY'],
    [/\b(?:sk|pk|rk)-[A-Za-z0-9_-]{16,}/g, 'API_KEY'],
    [/\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})/g, 'GITHUB_TOKEN'],
    [/\bglpat-[A-Za-z0-9_-]{16,}/g, 'GITLAB_TOKEN'],
    [/\bnpm_[A-Za-z0-9]{20,}/g, 'NPM_TOKEN'],
    [/\bhf_[A-Za-z0-9]{20,}/g, 'HF_TOKEN'],
    [/\bwhsec_[A-Za-z0-9+/=]{16,}/g, 'WEBHOOK_SECRET'],
    [/\bGOCSPX-[A-Za-z0-9_-]{16,}/g, 'GOOGLE_CLIENT_SECRET'],
    [/\bxox[a-z]-[A-Za-z0-9-]{10,}/g, 'SLACK_TOKEN'],
    [/\b(?:AKIA|ASIA)[A-Z0-9]{16}/g, 'AWS_ACCESS_KEY_ID'],
    [/\bAIza[A-Za-z0-9_-]{30,}/g, 'GOOGLE_API_KEY'],
    [/\bya29\.[A-Za-z0-9_-]{20,}/g, 'GOOGLE_ACCESS_TOKEN'],
    [/\btskey-[A-Za-z0-9-]{10,}/g, 'TAILSCALE_AUTH_KEY'],
    [/\bSG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}/g, 'SENDGRID_API_KEY'],
    [/\b\d{8,10}:AA[A-Za-z0-9_-]{30,}/g, 'TELEGRAM_BOT_TOKEN'],
    [/\beyJ[A-Za-z0-9_-]{8,4000}\.[A-Za-z0-9_-]{8,}(?:\.[A-Za-z0-9_-]*)?/g, 'ACCESS_TOKEN'],
  ];
  const ASSIGNED = /(["']?)\b([A-Z][A-Z0-9_]{1,127})\1\s*[:=]\s*(["'`]?)$/;
  const LOOK_BACK = 200;

  const isBlock = value => value.startsWith('-----BEGIN');
  const real = value => {
    if (isBlock(value)) return /[A-Za-z0-9+/]{40}/.test(value);
    if (/^[spr]k[-_]/.test(value) && !/[A-Za-z0-9]{16}/.test(value)) return false;
    return /\d/.test(value) || /^A[KS]IA/.test(value) || (/[a-z]/.test(value) && /[A-Z]/.test(value.replace(/^GOCSPX/, '')));
  };
  const whole = value => {
    if (!isBlock(value) || /-----END [A-Z0-9 ]*PRIVATE KEY-----$/.test(value)) return value;
    const lines = value.split('\n');
    const end = lines.findIndex((l, i) => i && !/^\s*(?:[A-Za-z0-9+/=]*|(?:Proc-Type|DEK-Info): .*)\s*$/.test(l));
    return (end < 0 ? value : lines.slice(0, end).join('\n')).trimEnd();
  };

  function hide(text, to) {
    return SHAPES.reduce((s, [re]) => s.replace(re, () => to), text);
  }

  function found(text, value, start, name) {
    const end = start + value.length;
    const m = text.slice(Math.max(0, start - LOOK_BACK), start).match(ASSIGNED);
    if (!m || !/_|KEY|TOKEN|SECRET/.test(m[2]) || (m[3] && text[end] !== m[3])) return { value, name, start, end };
    return { value, name: m[2], start: start - m[0].length, end: end + m[3].length };
  }

  function find(text) {
    const hits = SHAPES.flatMap(([re, name]) => [...text.matchAll(re)].map(m => ({ value: whole(m[0]), at: m.index, name })));
    hits.sort((a, b) => a.at - b.at || b.value.length - a.value.length);
    const out = [];
    let past = 0;
    for (const hit of hits) {
      if (hit.at < past || !real(hit.value)) continue;
      past = hit.at + hit.value.length;
      out.push(found(text, hit.value, hit.at, hit.name));
    }
    return out;
  }

  function swap(text, to) {
    let out = '', at = 0;
    for (const k of find(text)) {
      const now = to(k);
      if (now == null) continue;
      out += text.slice(at, k.start) + now;
      at = k.end;
    }
    return out + text.slice(at);
  }

  return { hide, find, swap, isBlock };
})();
if (typeof module !== 'undefined') module.exports = KEY_SHAPES;
