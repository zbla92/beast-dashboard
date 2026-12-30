'use strict';
const SHARED_CHAT = (() => {
  const fileBase = p => String(p || '').split('/').pop();
  const hostOf = url => { const m = /^\s*[a-z][a-z\d+.-]*:\/\/(?:[^/?#]*@)?([^/?#]+)/i.exec(url); return m ? m[1].toLowerCase() : url; };

  // one tool call -> { icon, label, sub, meta, cat, tag, title, diff }; cat drives the group summary
  function toolLook(t) {
    const n = t.name || '';
    const look = (icon, label, cat, more) => ({ icon, label, sub: '', meta: '', cat, tag: null, title: '', diff: null, ...more });
    const known = (detail, label) => detail ? label : t.what || n;
    if (n === 'Bash' || n === 'PowerShell') return look('$', t.desc || t.cmd || t.what || 'command', 'cmd', { sub: t.desc && t.cmd || '', meta: t.bg ? 'background' : '' });
    if (n === 'Read') return look('◱', known(t.file, 'Read ' + fileBase(t.file)), 'read', { meta: t.image ? 'image' : t.lines ? t.lines + ' lines' : '', title: t.file || '' });
    if (n === 'Edit' || n === 'MultiEdit') return look('fileText', known(t.file, 'file edited: ' + fileBase(t.file)), 'edit', { diff: t, title: t.file || '' });
    if (n === 'Write') return look('fileText', known(t.file, (t.created ? 'file created: ' : 'file written: ') + fileBase(t.file)), 'edit', { diff: t, title: t.file || '' });
    if (n === 'NotebookEdit') return look('fileText', known(t.file, 'file edited: ' + fileBase(t.file)), 'edit');
    if (n === 'Grep' || n === 'Glob') return look('⌕', known(t.pattern, (n === 'Grep' ? 'Search ' : 'Find ') + t.pattern), 'search', { meta: t.count != null ? t.count + (n === 'Glob' ? ' files' : ' hits') : '' });
    if (n === 'Agent' || n === 'Task') return look('✦', known(t.desc, 'Agent · ' + t.desc), 'agent', { meta: [t.sub, t.bg ? 'background' : ''].filter(Boolean).join(' · ') });
    if (n === 'WebSearch') return look('⌕', known(t.query, 'Web search · ' + t.query), 'web');
    if (n === 'WebFetch') return look('↗', known(t.url, 'Fetch ' + hostOf(t.url)), 'web', { title: t.url || '' });
    if (n === 'TodoWrite') return look('☑', 'Updated the to-do list', 'other', { tag: 'to-do list' });
    if (n === 'Skill') return look('◆', t.what || 'Skill', 'other', { tag: 'a skill' });
    const mcp = /^mcp__(.+?)__(.+)$/.exec(n);
    if (mcp) { const server = mcp[1].replace(/^claude[-_]in[-_]/, '').replace(/^claude_ai_/, '').replace(/_/g, ' '); return look('⚙', server + ' · ' + mcp[2].replace(/_/g, ' '), 'other', { tag: server }); }
    return look('⚙', t.what || n, 'other', { tag: n });
  }

  // "claude-opus-5[1m]" -> "Opus 5 · 1M", "claude-fable-5-1" -> "Fable 5.1", "claude-haiku-4-5-20251001" -> "Haiku 4.5"
  function modelName(id) {
    if (typeof id !== 'string' || !id) return null;
    if (/^(gpt|o\d|codex)/i.test(id)) return id;
    const [, base, size] = /^([\s\S]*?)(?:-(?:\d{8}|latest))?(?:\[(\w+)\])?$/.exec(id);
    const old = /^claude-(\d{1,2})(?:-(\d{1,2}))?-([a-z]+)$/i.exec(base);
    const now = /^(?:claude-)?([a-z]+)(?:-(\d{1,2})(?:-(\d{1,2}))?)?$/i.exec(base);
    if (!old && !now) return id;
    const [family, major, minor] = old ? [old[3], old[1], old[2]] : now.slice(1);
    return family[0].toUpperCase() + family.slice(1) + (major ? ' ' + major + (minor ? '.' + minor : '') : '') + (size ? ' · ' + size.toUpperCase() : '');
  }

  function pathOf(op) {
    const path = Array.isArray(op) ? op[0] : null;
    if (!Array.isArray(path) || !path.length) throw new Error('An op needs a path');
    return path.map(part => {
      if (typeof part !== 'string' && typeof part !== 'number') throw new Error('A path has only names and numbers');
      if (String(part) === '__proto__') throw new Error('A path has a refused name');
      return String(part);
    });
  }

  function indexOf(list, key) {
    const index = /^\d+$/.test(key) ? Number(key) : -1;
    if (index < 0 || index >= list.length) throw new Error('A path leads nowhere');
    return index;
  }

  function childOf(parent, key) {
    const child = Array.isArray(parent) ? parent[indexOf(parent, key)] : Object.hasOwn(parent, key) ? parent[key] : null;
    if (typeof child !== 'object' || child === null) throw new Error('A path leads nowhere');
    return child;
  }

  function put(parent, key, value) {
    parent[Array.isArray(parent) ? indexOf(parent, key) : key] = value;
  }

  function applyOps(state, ops) {
    if (!Array.isArray(ops)) throw new Error('A patch needs a list of ops');
    const copies = new Set();
    const own = value => {
      if (copies.has(value)) return value;
      const copy = Array.isArray(value) ? [...value] : { ...value };
      copies.add(copy);
      return copy;
    };
    const next = own(state);
    for (const op of ops) {
      const path = pathOf(op), last = path.pop();
      let parent = next;
      for (const key of path) {
        const child = own(childOf(parent, key));
        put(parent, key, child);
        parent = child;
      }
      if (op.length > 1) put(parent, last, op[1]);
      else if (Array.isArray(parent)) throw new Error('A patch cannot delete a list entry');
      else delete parent[last];
    }
    return next;
  }

  const HIDDEN = /[\0-\x08\x0b-\x1f\x7f-\x9f\u00ad\u061c\u115f\u1160\u180e\u200b-\u200f\u2028-\u202e\u2060-\u206f\u2800\u3164\ufeff\uffa0\u{e0000}-\u{e0fff}]/gu;
  const visibleText = text => text.replace(HIDDEN, char => '\\u' + char.codePointAt(0).toString(16).padStart(4, '0'));

  const textIn = (input, key) => typeof input[key] === 'string' ? input[key] : '';
  const NOT_SHOWN = '[the change is not shown]';
  const changeShown = c => !!c && textIn(c, 'path') !== '' && typeof c.diff === 'string' && (c.diff !== '' || ['add', 'delete'].includes(c.kind?.type) || !!c.kind?.move_path);
  function changeText(c) {
    const path = c?.path ?? '?', kind = c?.kind?.type, to = c?.kind?.move_path;
    const what = kind === 'add' ? `Create ${c.diff === '' ? 'the empty file ' : ''}${path}` : kind === 'delete' ? `Delete ${path}` : to ? `Move ${path} to ${to}` : `Edit ${path}`;
    const body = changeShown(c) ? c.diff : NOT_SHOWN;
    return body ? `${what}\n${body}` : what;
  }
  const networkText = input => textIn(input, 'host') && `Connect to ${input.host}${textIn(input, 'protocol') && ` over ${input.protocol}`}`;
  function wantOf(tool, input) {
    if (tool === 'Network') return 'use the network';
    const kinds = tool === 'Edit' && Array.isArray(input?.changes) ? input.changes.map(c => c?.kind?.type) : [];
    const verb = { add: 'create', delete: 'delete' }[kinds[0]];
    return verb && kinds.every(k => k === kinds[0]) ? `${verb} ${kinds.length === 1 ? 'a file' : kinds.length + ' files'}` : `use ${tool}`;
  }
  function wholeInput(tool, input) {
    const file = textIn(input, 'file_path') || textIn(input, 'notebook_path');
    switch (tool) {
      case 'Bash': case 'PowerShell': {
        const command = textIn(input, 'command');
        return command && input.dangerouslyDisableSandbox ? `${command}\n[outside the sandbox]` : command;
      }
      case 'Read': return file && `Read ${file}`;
      case 'Write': return file && `Write ${file}\n${typeof input.content === 'string' ? input.content : NOT_SHOWN}`;
      case 'Edit': {
        if (Array.isArray(input.changes)) return input.changes.map(changeText).join('\n\n');
        const what = typeof input.new_string === 'string' ? `replace:\n${textIn(input, 'old_string')}\nwith:\n${input.new_string}` : NOT_SHOWN;
        return file && `Edit ${file}${input.replace_all ? ' (every match)' : ''}\n${what}`;
      }
      case 'WebFetch': return textIn(input, 'url');
      case 'WebSearch': return textIn(input, 'query');
      case 'Network': return networkText(input);
      default: return '';
    }
  }

  function commandOf(tool, input) {
    const whole = wholeInput(tool, input) || (Object.keys(input).length ? `${tool} ${JSON.stringify(input, null, 1)}` : tool);
    return visibleText(whole.replace(/\r\n/g, '\n')).replace(/\n(?:[^\S\n]*\n){3,}/g, gap => `\n[${gap.split('\n').length - 2} empty lines]\n`);
  }

  const UNREAD_COMMAND = 'input for a running command';
  function showsWhole(tool, input) {
    if (!input) return false;
    const has = key => typeof input[key] === 'string', filled = key => textIn(input, key).trim() !== '';
    switch (tool) {
      case 'Bash': case 'PowerShell': return filled('command') && input.command !== UNREAD_COMMAND;
      case 'Write': return filled('file_path') && has('content');
      case 'Edit':
        if (Array.isArray(input.changes)) return input.changes.length > 0 && input.changes.every(changeShown);
        return filled('file_path') && has('old_string') && has('new_string');
      case 'Network': return filled('host');
      default: return true;
    }
  }

  function eventText(text) {
    const done = /^Background command "([^]+)" completed(?: \(exit code 0\))?$/.exec(text);
    return done ? `${done[1]} · done` : text;
  }

  const SHOW_WIDTHS = [320, 390, 520, 728, 1000];
  const SHOW = /^show:([a-z0-9]{16})(?:\?h=(\d{1,5}(?:,\d{1,5}){4}))?$/;
  const fitShow = height => Math.min(4000, Math.max(40, Math.ceil(height)));
  function showOf(src) {
    const m = SHOW.exec(src);
    return m ? { id: m[1], heights: m[2] ? m[2].split(',').map(Number) : [] } : null;
  }
  function showHeight(heights, width) {
    if (heights.length !== SHOW_WIDTHS.length) return 320;
    const above = SHOW_WIDTHS.findIndex(w => w >= width);
    if (above < 0) return fitShow(heights[heights.length - 1]);
    return fitShow(SHOW_WIDTHS[above] === width || !above ? heights[above] : Math.max(heights[above - 1], heights[above]));
  }
  const showLine = (title, id, heights) => `![${title.replace(/[[\]\\`\s]+/g, ' ').trim()}](show:${id}${heights.length ? `?h=${heights.map(fitShow).join(',')}` : ''})`;

  const DEVICE_PAGE = 'https://auth.openai.com/codex/device';
  const SIGN_IN_PAGE = /^https:\/\/(?:[a-z\d-]+\.)*(?:claude\.com|claude\.ai|anthropic\.com)\/(?:[\w.~-]+\/)*oauth\/authorize\?[^\s\\]*$/i;
  const loginLive = login => !!login && ['starting', 'waiting', 'checking'].includes(login.state);
  const signInUrl = (url, codex) => typeof url === 'string' && (codex ? url === DEVICE_PAGE : SIGN_IN_PAGE.test(url)) ? url : '';
  function codeProblem(code, url) {
    if (/^https?:/i.test(code)) return 'That is a link, not the code. Copy the code the page shows.';
    if (/\s/.test(code)) return 'That is not the code. Copy only the code the page shows.';
    const given = code.split('#')[1], asked = /[?&]state=([^&#]+)/.exec(url || '');
    if (asked && !given) return 'That is not the whole code. Copy all of it, including the # in the middle.';
    return asked && given !== asked[1] ? 'This code is from an earlier page. Open the sign-in page again.' : '';
  }
  function signInCard(auth, name, chat) {
    if (!chat || chat.mode !== 'chat' || chat.apiProvider) return null;
    const account = chat.account || 'personal', a = auth && auth[account];
    if (!a) return null;
    const waiting = a.retry || [];
    if (a.needsLogin) return { kind: loginLive(a.login) ? 'open' : 'expired', account, waiting };
    return waiting.includes(name) ? { kind: 'retry', account, waiting } : null;
  }

  return { toolLook, modelName, applyOps, visibleText, commandOf, showsWhole, changeText, networkText, wantOf, eventText, SHOW_WIDTHS, fitShow, showOf, showHeight, showLine, loginLive, signInUrl, codeProblem, signInCard };
})();
if (typeof module !== 'undefined') module.exports = SHARED_CHAT;
