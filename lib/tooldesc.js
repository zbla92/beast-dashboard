'use strict';
const { showsWhole, changeText, networkText } = require('../public/shared-chat');

const trim = (s, n) => { s = String(s ?? '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
// One line describing a tool call, for the card ("Bash: npm test", "Edit app.js").
function describeTool(name, input) {
  input = input || {};
  const base = p => String(p || '').split('/').pop();
  switch (name) {
    case 'Bash': case 'PowerShell': return trim(input.description || input.command, 90);
    case 'Edit': case 'Write': case 'Read': case 'NotebookEdit': return `${name} ${base(input.file_path || input.notebook_path)}`;
    case 'Grep': return `Grep ${trim(input.pattern, 40)}`;
    case 'Glob': return `Glob ${trim(input.pattern, 40)}`;
    case 'Agent': return `Agent: ${trim(input.description || input.prompt, 70)}`;
    case 'WebFetch': try { return 'Fetch ' + new URL(input.url).host; } catch { return 'WebFetch'; }
    case 'WebSearch': return `Search ${trim(input.query, 60)}`;
    case 'Skill': return `Skill ${input.skill || ''}`;
    default: return name || '?';
  }
}

const HIDDEN = /[\0-\x08\x0b-\x1f\x7f-\x9f\u00ad\u061c\u115f\u1160\u180e\u200b-\u200f\u2028-\u202e\u2060-\u206f\u2800\u3164\ufeff\uffa0\udb40]/g;
const ASKED_MAX = 8000;
const UNSHOWN = '[the change is not shown]';
function wholeOf(name, input) {
  const file = input.file_path || input.notebook_path;
  switch (name) {
    case 'Bash': case 'PowerShell': return input.command && input.command + (input.dangerouslyDisableSandbox ? '\n[outside the sandbox]' : '');
    case 'Read': return file && `Read ${file}`;
    case 'Write': return file && `Write ${file}\n${input.content ?? UNSHOWN}`;
    case 'Edit':
      if (Array.isArray(input.changes)) return input.changes.map(changeText).join('\n\n');
      return file && `Edit ${file}${input.replace_all ? ' (every match)' : ''}\n${input.new_string === undefined ? UNSHOWN : `replace:\n${input.old_string}\nwith:\n${input.new_string}`}`;
    case 'WebFetch': return input.url;
    case 'WebSearch': return input.query;
    case 'Network': return networkText(input);
  }
}
function askedOf(name, input) {
  input = input || {};
  const whole = String(wholeOf(name, input) || (Object.keys(input).length ? `${name} ${JSON.stringify(input, null, 1)}` : name || '?'));
  const text = (whole.includes(UNSHOWN) || showsWhole(name, input) ? whole : `${whole}\n${UNSHOWN}`)
    .replace(/\r\n/g, '\n')
    .replace(HIDDEN, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'))
    .replace(/\n(?:[^\S\n]*\n){3,}/g, gap => `\n[${gap.split('\n').length - 2} empty lines]\n`);
  if (text.length <= ASKED_MAX) return text;
  const half = ASKED_MAX / 2;
  return `[${text.length - ASKED_MAX} characters in the middle are left out]\n${text.slice(0, half)}\n[…]\n${text.slice(-half)}`;
}

module.exports = { describeTool, askedOf, UNSHOWN };
