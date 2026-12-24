'use strict';
// Hides what looks like a key, a token or a password in the text of old chats before it is shown to a model or a chat.
// It knows the common shapes only, so it lowers the risk and does not remove it.
const HIDDEN = '[hidden]';
const Q = '["\'`*\\\\]{0,8}';
const PLAIN = '[^\\s"\'`*,;|\\\\]';
const VALUE = `(?:"[^"\\n]{4,200}"|'[^'\\n]{4,200}'|${Q}${PLAIN}{4,})`;
const DIGIT = `(?=${Q}${PLAIN}*\\d)`;
const PASSWORD = '(?:password|passwd|passphrase|lozinka|šifra|sifra)';
const TOKEN = '(?:secret|token|api[ _-]?key|access[ _-]?key|private[ _-]?key|credential)';
const RULES = [
  [/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g, HIDDEN],
  [/\b(?:sk|pk|rk)[-_][A-Za-z0-9_-]{16,}/g, HIDDEN],
  [/\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|glpat-[A-Za-z0-9_-]{16,}|npm_[A-Za-z0-9]{20,}|hf_[A-Za-z0-9]{20,}|whsec_[A-Za-z0-9+/=]{16,}|GOCSPX-[A-Za-z0-9_-]{16,}|xox[a-z]-[A-Za-z0-9-]{10,}|(?:AKIA|ASIA)[A-Z0-9]{16}|AIza[A-Za-z0-9_-]{30,}|ya29\.[A-Za-z0-9_-]{20,}|tskey-[A-Za-z0-9-]{10,}|SG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}|\d{8,10}:AA[A-Za-z0-9_-]{30,})/g, HIDDEN],
  [/\beyJ[A-Za-z0-9_-]{8,4000}\.[A-Za-z0-9_-]{8,}(?:\.[A-Za-z0-9_-]*)?/g, HIDDEN],
  [/\b(Authorization["'`]?:\s*["'`]?[A-Za-z]{3,20})\s+[A-Za-z0-9._~+/=-]{12,}/gi, `$1 ${HIDDEN}`],
  [/\b(bearer|Bearer|BEARER|basic|Basic|BASIC)\s+(?=[a-z._~+/-]*[A-Z0-9=])[A-Za-z0-9._~+/=-]{12,}/g, `$1 ${HIDDEN}`],
  [/(\b[a-z][a-z0-9+.-]{0,20}:\/\/[^\s/:@]{0,200}:)[^\s/@]{1,500}@/gi, `$1${HIDDEN}@`],
  [/(\bcurl\b[^\n]{0,300}?\s(?:-u|--user)[ =]["']?[^\s:"']{1,100}:)[^\s"']{3,}/g, `$1${HIDDEN}`],
  [/(\bsshpass\s+-p\s*)["']?[^\s"']{3,}["']?/g, `$1${HIDDEN}`],
  [new RegExp(`(\\b[A-Z][A-Z0-9_]{0,60}(?:_KEY|_SECRET|_TOKEN|_PASS)${Q}\\s*[:=]\\s*)(?!process\\.|os\\.|["']?\\$)${VALUE}`, 'g'), `$1${HIDDEN}`],
  [new RegExp(`((?:${PASSWORD}|pwd)${Q}\\s*[:=]\\s*)(?!(?:string|must|required|null|undefined|true|false)\\b|["']?\\$)${VALUE}`, 'gi'), `$1${HIDDEN}`],
  [new RegExp(`((?:${PASSWORD}|pwd)${Q}(?:\\s+(?:is|je)\\s+|\\s*\\|\\s*))${DIGIT}${VALUE}`, 'gi'), `$1${HIDDEN}`],
  [new RegExp(`(${PASSWORD}[ \\t]+)${DIGIT}${VALUE}`, 'gi'), `$1${HIDDEN}`],
  [new RegExp(`(${TOKEN}[A-Za-z_]{0,40}${Q}(?:\\s*[:=|]\\s*|\\s+(?:is|je)\\s+))${DIGIT}${Q}${PLAIN}{8,}`, 'gi'), `$1${HIDDEN}`],
  [/(?<![A-Za-z0-9+/=])(?=[A-Za-z0-9+/]*[a-z])(?=[A-Za-z0-9+/]*[A-Z])(?=[A-Za-z0-9+/]*\d)[A-Za-z0-9+/]{60,}={0,2}/g, HIDDEN],
];

const mask = text => RULES.reduce((s, [re, to]) => s.replace(re, to), String(text ?? ''));

module.exports = { mask, HIDDEN };
