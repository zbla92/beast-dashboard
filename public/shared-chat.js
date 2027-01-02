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

  const SETUP = /^(?:cd|export|source|sleep|set|unset|mkdir|\.)\s|^\w+=\S*$/;
  function taskText(text) {
    const whole = String(text || '').trim();
    if (!/[;|>]|&&|^cd\s/.test(whole)) return whole;
    const steps = whole.split(/\s*(?:&&|\|\||;|\n)\s*/).filter(Boolean);
    const step = steps.find(one => !SETUP.test(one)) || steps[0] || whole;
    return step.split(/\s+(?:\d?>|&>|\|)/)[0].replace(/^(?:\w+=\S*\s+)+/, '').trim() || whole;
  }

  function eventText(text) {
    const done = /^Background command "([^]+)" completed(?: \(exit code 0\))?$/.exec(text);
    return done ? `${done[1]} · done` : text;
  }

  function lastAnswer(turns) {
    const last = turns.findLast(t => t.role === 'assistant' && (t.answered || t.dur));
    return last ? last.id : null;
  }
  function opensAt(turns, seen) {
    const answer = turns.findLastIndex(t => t.role === 'assistant'), last = turns[answer];
    if (!last || !(last.answered || last.dur) || last.id === seen || turns.slice(answer + 1).some(t => t.role !== 'event')) return null;
    const asked = turns.findLastIndex(t => t.role === 'user'), read = turns.findIndex(t => t.id === seen);
    const first = read > asked ? turns.slice(read + 1).find(t => !t.replaced) : turns[asked];
    return first ? first.id : null;
  }

  const undelivered = (live, sending) => (live?.dropped || []).filter(d => !sending.includes(d.msgId)).sort((a, b) => a.at - b.at);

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

  const REASKS = [{ id: 'shorter', label: 'Shorter' }, { id: 'simpler', label: 'Simpler' }];
  const REASK_WAYS = { shorter: 'Write it again much shorter, only what I need to know or decide.', simpler: 'Explain it again in simple words, short sentences, no jargon, a small example where it helps.' };
  const REASK_RULES = 'Use the same language as that reply and do no other work. If it is a draft or a message for somebody, the new version is that draft.';
  const REASK_NAME_MAX = 80;
  const plainLine = line => line.replace(/^\s*```.*$/, '').replace(/^(?:\s*(?:#{1,6}|>|[-*+]|\d+[.)]|\[[ xX]\])(?=\s))+/, '').replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*`~|]+|(?<![\p{L}\p{N}])_+|_+(?![\p{L}\p{N}])/gu, '').replace(/\s+/g, ' ').trim();
  function reask(id, reply, last) {
    const chars = [...(String(reply || '').split('\n').map(plainLine).find(line => /[\p{L}\p{N}]/u.test(line)) || '')];
    const start = chars.length > REASK_NAME_MAX ? chars.slice(0, REASK_NAME_MAX).join('').trimEnd() + '…' : chars.join('');
    const which = last ? 'About your last reply.' : start ? `About your earlier reply that begins "${start}".` : 'About an earlier reply of yours.';
    return `${which} ${REASK_WAYS[id]} ${REASK_RULES}`;
  }

  const longChat = claude => claude?.long ? { title: 'This chat is long', text: `Compacted ${claude.long.compacts} times, so early details are lost.` } : null;
  const CONTINUE_FRESH = 'Finish the step you are on, then go on with a clean context: run bd-clear with a full note (goal, what is done, decisions, what is open, next step). If nothing is open, the note says to wait for my next message.';

  const LABEL_MAX = 60;
  function middle(text, max) {
    const chars = [...text];
    if (chars.length <= max) return text;
    const tail = Math.floor((max - 1) / 2);
    return chars.slice(0, max - 1 - tail).join('') + '…' + chars.slice(-tail).join('');
  }

  function trimLink(raw) {
    let end = raw.length, unopened = raw.split(')').length - raw.split('(').length;
    while (end && (".,;:!?'*]".includes(raw[end - 1]) || (raw[end - 1] === ')' && unopened > 0))) {
      if (raw[end - 1] === ')') unopened--;
      end--;
    }
    return raw.slice(0, end);
  }

  const ICON_SITES = new Set(['amazon.com', 'anthropic.com', 'apple.com', 'appstoreconnect.apple.com', 'arxiv.org', 'atlassian.com', 'atlassian.net', 'aws.amazon.com', 'bitbucket.org', 'calendar.google.com', 'caniuse.com', 'chatgpt.com', 'claude.ai', 'claude.com', 'cloudflare.com', 'codepen.io', 'coolify.io', 'dev.to', 'developer.android.com', 'developer.apple.com', 'developer.mozilla.org', 'discord.com', 'docker.com', 'docs.google.com', 'drive.google.com', 'expo.dev', 'facebook.com', 'figma.com', 'google.com', 'graphql.org', 'hetzner.com', 'huggingface.co', 'instagram.com', 'jira.com', 'jsdelivr.com', 'kotlinlang.org', 'learn.microsoft.com', 'linear.app', 'linkedin.com', 'loom.com', 'mail.google.com', 'maps.google.com', 'medium.com', 'meet.google.com', 'microsoft.com', 'mongodb.com', 'netlify.com', 'news.ycombinator.com', 'nextjs.org', 'nodejs.org', 'notion.so', 'npmjs.com', 'openai.com', 'paypal.com', 'play.google.com', 'postgresql.org', 'posthog.com', 'prisma.io', 'pypi.org', 'python.org', 'react.dev', 'reactnative.dev', 'reddit.com', 'redis.io', 'sentry.io', 'slack.com', 'spotify.com', 'sqlite.org', 'stackoverflow.com', 'stripe.com', 'supabase.com', 'swift.org', 't3.chat', 't3.gg', 'tailscale.com', 'tailwindcss.com', 'telegram.org', 'trello.com', 'twitter.com', 'typescriptlang.org', 'unpkg.com', 'vercel.com', 'vimeo.com', 'whatsapp.com', 'wikipedia.org', 'x.com', 'youtube.com']);
  function iconHost(host) {
    const labels = String(host).toLowerCase().replace(/\.$/, '').split('.');
    if (labels.length > 10 || !labels.every(label => /^[a-z\d-]{1,63}$/.test(label))) return null;
    return labels.map((_, i) => labels.slice(i).join('.')).find(name => ICON_SITES.has(name)) || null;
  }

  function addressOf(url) {
    const m = typeof url === 'string' && !/[\s\0-\x1f\x7f]/.test(url) && /^(https?):\/\/(?:[^/\\?#]*@)?(\[[\da-f:.]+\]|[^/\\?#:@[\]]+)(?::(\d*))?(?=[/?#]|$)([^]*)$/i.exec(url);
    if (!m) return null;
    const port = m[3] && m[3] !== (m[1].toLowerCase() === 'https' ? '443' : '80') ? ':' + m[3] : '';
    return { host: m[2].toLowerCase().replace(/\.$/, ''), port, rest: m[4] };
  }

  const GITHUB_OWN = new Set(['about', 'account', 'apps', 'codespaces', 'collections', 'contact', 'customer-stories', 'enterprise', 'enterprises', 'events', 'explore', 'features', 'issues', 'login', 'marketplace', 'new', 'notifications', 'organizations', 'orgs', 'pricing', 'pulls', 'search', 'security', 'sessions', 'settings', 'site', 'solutions', 'sponsors', 'stars', 'topics', 'trending', 'users']);
  function githubOf(rest) {
    const m = /^\/([a-z\d][a-z\d-]{0,38})\/([\w.-]{1,100})(?:\/([^?#]*))?(?:[?#]|$)/i.exec(rest);
    if (!m || GITHUB_OWN.has(m[1].toLowerCase()) || /^\.+$/.test(m[2])) return null;
    const name = m[2].replace(/\.git$/, ''), repo = `${m[1]}/${name}`, page = (m[3] || '').replace(/\/$/, '');
    if (!page) return { kind: 'repo', label: repo, repo, number: null };
    const thread = /^(pull|issues)\/([1-9]\d{0,9})(?:\/|$)/.exec(page);
    if (thread) return { kind: thread[1] === 'pull' ? 'pull' : 'issue', label: `${name}#${thread[2]}`, repo, number: Number(thread[2]) };
    const commit = /^commit\/([\da-f]{7,40})$/i.exec(page);
    return commit && { kind: 'commit', label: `${name}@${commit[1].slice(0, 7)}`, repo, number: null };
  }

  function readable(rest) {
    try { return decodeURI(rest).replace(/\s/g, '%20'); } catch { return rest; }
  }
  function shortAddress({ host, port, rest }) {
    const name = host.replace(/^www\./, '') + port, chars = [...name];
    const site = chars.length > 40 ? '…' + chars.slice(-39).join('') : name;
    return visibleText(site + middle(readable(rest.replace(/\/$/, '')), LABEL_MAX - [...site].length));
  }

  const GITHUB_HOSTS = ['github.com', 'www.github.com'];
  const MARKS = { 'github.com': 'github', 'www.github.com': 'github', 'gist.github.com': 'github', 'gitlab.com': 'gitlab', 'www.gitlab.com': 'gitlab' };
  const sameAddress = (a, b) => { const plain = url => url.replace(/^https?:\/\//i, '').replace(/\/$/, ''); return plain(a) === plain(b); };
  const TURNING = /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;
  const LIKE_ADDRESS = /^(?:[a-z\d-]+\.)+[a-z]{2,}(?::\d+)?\//i;
  function hostIn(text) {
    const plain = (text || '').replace(HIDDEN, '').replace(/[*_`~]/g, '').trim();
    const sure = LIKE_ADDRESS.test(plain) || Object.hasOwn(MARKS, plain.toLowerCase()) || iconHost(plain);
    return addressOf(sure ? 'https://' + plain : plain)?.host;
  }
  const sameHost = (a, b) => a.replace(/^www\./, '') === b.replace(/^www\./, '');
  function misnamed(url, text) {
    const at = addressOf(url), named = hostIn(text);
    return !!at && !!named && !sameHost(named, at.host);
  }
  function linkOf(url, text) {
    const at = addressOf(url);
    if (!at) return null;
    const known = GITHUB_HOSTS.includes(at.host) && !at.port ? githubOf(at.rest) : null;
    const bare = !text || sameAddress(text, url) || misnamed(url, text);
    return {
      kind: known ? known.kind : 'web',
      label: !bare ? text.replace(TURNING, visibleText) : known ? known.label : shortAddress(at),
      host: at.host,
      icon: Object.hasOwn(MARKS, at.host) ? MARKS[at.host] : iconHost(at.host) ? 'site' : 'globe',
      full: url,
      repo: known ? known.repo : null,
      number: known ? known.number : null,
    };
  }

  const PULL_STATES = { open: 'Open', draft: 'Draft', merged: 'Merged', closed: 'Closed' };
  function pullCard(pull) {
    if (!pull || !Object.hasOwn(PULL_STATES, pull.state)) return null;
    return { label: PULL_STATES[pull.state], where: `${pull.repo} #${pull.number}`, title: pull.title, by: pull.author ? `by ${pull.author}` : null };
  }

  const fileLabel = (path, line) => visibleText(middle(fileBase(path), LABEL_MAX)) + (line ? ':' + line : '');
  function fileOf(href, text) {
    const [, path, at] = /^([^]*?)(?::(\d+)(?::\d+)?)?$/.exec(href), line = Number(at) || null;
    return { path, line, label: text && text !== href && text !== path ? text : fileLabel(path, line) };
  }
  const fileAddress = (path, line) => '/?file=' + encodeURIComponent(path + (line ? ':' + line : ''));

  const isVideo = path => /\.(mp4|mov|webm)$/i.test(path);
  const PICTURE_END = '\\.(?:png|jpe?g|gif|webp|mp4|mov|webm)';
  const PICTURE_MARK = `\\[([^\\]\\n]*)\\]\\((?:<(~?/[^<>\`\\n]+?${PICTURE_END})>|(~?/[^\\s()<>\`]+?${PICTURE_END}))\\)`;
  const PICTURE_ALONE = new RegExp(`!?${PICTURE_MARK}|\`(~?/[^<>\`\\n]+?${PICTURE_END})\`(?=[\\s,;·]|$)|(~?/[^\\s<>\`|*,;"'()[\\]]+?${PICTURE_END})(?=[\\s,;·]|$)`, 'iy');
  const PICTURE_INSIDE = new RegExp(`\`[^\`\\n]+\`|!${PICTURE_MARK}`, 'gi');
  const pictureDest = path => /[\s()]/.test(path) ? `<${path}>` : path;
  const pictureAlt = (alt, path) => (alt || '').replace(/[[\]\\`*\s]+/g, ' ').trim() || fileBase(path).replace(/[[\]\\]+/g, ' ');

  function picturesAlone(line) {
    let end = line.length;
    while (end && /[\s.:]/.test(line[end - 1])) end--;
    const text = line.slice(0, end), found = [];
    PICTURE_ALONE.lastIndex = 0;
    while (PICTURE_ALONE.lastIndex < text.length) {
      const m = PICTURE_ALONE.exec(text);
      if (!m || /\s(?:~?\/|--)/.test(m[4])) return [];
      const path = m[2] || m[3] || m[4] || m[5];
      found.push({ path, alt: pictureAlt(m[1], path) });
      PICTURE_ALONE.lastIndex += /^[\s,;·]*/.exec(text.slice(PICTURE_ALONE.lastIndex))[0].length;
    }
    return found;
  }

  function pictureText(text, resolve, shown = new Set()) {
    const out = [];
    const fresh = path => { const file = resolve(path); return !shown.has(file) && !!shown.add(file); };
    let fence = '', dropped = false;
    for (const line of text.split('\n')) {
      const quote = /^(?: {0,3}> ?)*/.exec(line)[0], inner = line.slice(quote.length);
      const body = inner.replace(/^\s*(?:(?:[-*+]|\d{1,9}[.)])\s+(?:\[[ xX]\]\s+)?)?/, '');
      const mark = /^(`{3,}|~{3,})/.exec(body)?.[1];
      const afterDrop = dropped;
      dropped = false;
      if (fence) {
        if (mark && mark[0] === fence[0] && mark.length >= fence.length && body.trim() === mark) fence = '';
        out.push(line);
        continue;
      }
      if (mark && !(mark[0] === '`' && body.slice(mark.length).includes('`'))) fence = mark;
      if (fence || body.startsWith('|')) { out.push(line); continue; }
      const alone = picturesAlone(body);
      if (alone.length && alone.every(p => resolve(p.path))) {
        const kept = alone.filter(p => fresh(p.path));
        if (kept.length) out.push(quote + kept.map(p => `![${p.alt}](${pictureDest(p.path)})`).join(' '));
        else dropped = !out.length || !out[out.length - 1].trim();
        continue;
      }
      if (afterDrop && !line.trim()) continue;
      out.push(line.replace(PICTURE_INSIDE, (m, alt, spaced, plain) => {
        const path = spaced || plain;
        return !path || !resolve(path) || fresh(path) ? m : `[${pictureAlt(alt, path)}](${pictureDest(path)})`;
      }));
    }
    return { text: out.join('\n'), shown };
  }

  const MAKE_PLAN = 'Make a plan for this session with the plan CLI (plan new <topic> --title "<title>", then phases and task cards as in plan help, contracts first). Show me the plan and wait for my go before starting work.';

  const planContinue = topic => `Continue the plan ${topic}: run plan use ${topic}, then plan show, and carry on with it.`;
  const planUpdate = topic => `Update the plan ${topic} with the plan CLI: plan show --plan ${topic}, edit plan.md at the path from plan path --plan ${topic}, status changes only through plan start|done|fail|ask|answer|next|note. New work becomes new steps; if the plan was finished, run plan reopen --plan ${topic} after adding them. Do not change frozen contracts without asking me. Then tell me in a few lines what changed, and start on the new steps only if I said so.`;

  const PLAN_TRIES = 5;
  const planResting = claude => !!claude && (['idle', 'needs-you'].includes(claude.state) || (claude.state === 'error' && claude.unseen === false));
  const planClearing = (jobs, name) => (jobs || []).find(j => j.session === name && j.prompts[0] === '/clear' && j.state !== 'done' && j.state !== 'failed') || null;
  const planRunsIn = (plan, name, claude) => plan.sessions.includes(name) && !plan.complete && !plan.finished && plan.total > plan.done && !!claude && claude.state !== 'ended' && claude.mode === 'chat';
  function planRun({ plan, name, claude, auto, jobs, busy }) {
    if (!auto) return { on: false, stuck: false, stopping: false, line: '', text: 'Clears and continues by itself, no questions' };
    if (auto.stopping) {
      const after = `Stops after ${plan && plan.now ? plan.now.id : 'this step'}`;
      return { on: false, stuck: false, stopping: true, line: after, text: after };
    }
    const job = planClearing(jobs, name), resting = planResting(claude);
    if (auto.tries >= PLAN_TRIES && !busy && resting && !job) {
      const tries = `Stuck after ${PLAN_TRIES} tries`;
      return { on: true, stuck: true, stopping: false, line: tries, text: tries };
    }
    const left = plan ? plan.total - plan.done : 0, steps = `${left} step${left > 1 ? 's' : ''} left`;
    const text = job && job.state === 'waiting' && !resting ? 'Starts when Claude is free · ' + steps : plan && plan.now ? `Working on ${plan.now.id} · ${steps}` : steps;
    return { on: true, stuck: false, stopping: false, line: 'Running to the end', text };
  }

  const PACE_HOUR = 3600e3,PACE_DAY = 24 * PACE_HOUR;
  const PACE_LEN = { session: 5 * PACE_HOUR, week: 7 * PACE_DAY };
  const PACE_MIN_SHARE = 0.05;   // under 5% of the window gone (8 h of a week) the pace is mostly noise: no outlook yet
  // w: { pct, resetsAt, reset, observedAt (a live reading) }, len: window length (ms), asOf: when the poll read the %, now: the clock
  function pace(w, len, asOf, now) {
    if (!w || w.reset || !w.resetsAt || w.pct == null || !len) return null;
    const start = w.resetsAt - len; const at = Math.min(w.observedAt || asOf || now, now);
    const out = { tick: Math.min(1, Math.max(0, (now - start) / len)) };
    const gone = at - start;
    if (w.pct <= 0 || w.pct >= 100 || gone < len * PACE_MIN_SHARE || at >= w.resetsAt) return out;
    const rate = w.pct / gone;   // % per ms
    out.gone = gone;
    out.perDay = rate * PACE_DAY;
    out.atReset = w.pct + rate * (w.resetsAt - at);
    if (out.atReset < 100) return out;
    out.emptyAt = at + (100 - w.pct) / rate;
    out.early = w.resetsAt - out.emptyAt;
    out.budget = (100 - w.pct) / Math.max(PACE_HOUR, w.resetsAt - now) * PACE_DAY;   // % a day from now on that just lasts
    return out;
  }

  const PICTURE_MAX = 480, PICTURE_MIN = 64, PICTURE_GAP = 6, PICTURES_SHOWN = 9;
  function pictureTile(size, available) {
    const room = Math.min(PICTURE_MAX, available);
    if (!size) return { width: room, height: Math.round(room * 9 / 16), picture: null };
    const tall = size.width / size.height < 0.45;
    const scale = Math.min(1, room / size.width, tall ? PICTURE_MAX * 0.45 / size.width : PICTURE_MAX / size.height);
    const picture = { width: Math.max(1, Math.round(size.width * scale)), height: Math.max(1, Math.round(size.height * scale)) };
    return { width: Math.max(PICTURE_MIN, picture.width), height: Math.max(PICTURE_MIN, Math.min(PICTURE_MAX, picture.height)), picture };
  }
  function pictureGrid(count, available) {
    const room = Math.min(PICTURE_MAX, available), shown = Math.min(count, PICTURES_SHOWN);
    const columns = count === 2 || count === 4 || room < 400 ? 2 : 3;
    const width = Math.floor((room - PICTURE_GAP * (columns - 1)) / columns);
    return { columns, gap: PICTURE_GAP, width, height: Math.round(width * 3 / 4), wideFirst: columns === 2 && shown % 2 === 1, shown, more: count - shown };
  }

  function workOf(live, claude, page) {
    if (live && live.up !== false && !live.stale) {
      const working = live.state === 'working' || !!live.turn;
      return { working, since: working ? (live.state === 'working' && live.since) || live.turn?.startedAt || null : null };
    }
    if (claude?.state === 'working') return { working: true, since: claude.since || null };
    const working = claude?.mode !== 'chat' && !claude?.hooked && !!page?.pending;
    return { working, since: working ? page.since || null : null };
  }

  const SIGNALS = ['you', 'failed', 'limit', 'question', 'done', 'working', 'quiet', 'background', 'rest'];
  const SEEN_DWELL_MS = 4000, HOLD_MS = 1500;
  const GLANCE_OPEN_MS = 350, GLANCE_WARM_MS = 500, GLANCE_CLOSE_MS = 100, GLANCE_POLL_MS = 3000;
  const SIGNAL_LOOKS = { you: ['perm', 'bang'], failed: ['err', 'tri'], limit: ['limit', 'bars'], question: ['need', 'ask'], done: ['done', 'check'], working: ['work', 'dots'], quiet: ['wait', 'dash'], background: ['bg', 'ring'], rest: ['idle', 'none'] };
  const NEEDS = { sudo: 'sudo password', secret: 'a secret', delete: 'Mac delete', login: 'sign in' };
  const NEEDS_ROW = { sudo: 'Your sudo password', secret: 'A secret', delete: 'Mac delete', login: 'Sign in' };
  const counted = (n, what) => `${n} ${what}${n === 1 ? '' : 's'}`;

  function backgroundWords({ agents = 0, commands = 0, queued = 0 }) {
    const kinds = [agents && counted(agents, 'agent'), commands && counted(commands, 'command'), queued && 'queued'].filter(Boolean);
    const long = kinds.join(' · ') || 'queued';
    return { word: kinds.length > 1 ? `${agents + commands + queued} tasks` : long, long };
  }

  const neverUsed = cl => !cl.lastMessage && !cl.lastPrompt;
  function restText(cl) {
    if (neverUsed(cl)) return 'New chat';
    return [cl.interrupted && 'Stopped', cl.lastMessage].filter(Boolean).join(' · ');
  }

  function signalOf(claude) {
    const cl = claude || {}, st = cl.status || {}, ask = cl.ask, dim = !!cl.settled;
    const ended = cl.doneAt || st.since, behind = ['agents', 'command', 'waiting'].includes(st.key);
    const signal = (id, word, detail, since, { long = word, read = false } = {}) => {
      const fill = !read, tag = fill && ['you', 'failed', 'question'].includes(id), [tone, shape] = SIGNAL_LOOKS[id];
      return { id, word, long, detail: detail || '', tone, shape, fill, tag, bold: tag || id === 'done', counts: tag, going: ['you', 'working', 'quiet', 'background'].includes(id), since: since || null, dim };
    };
    if (st.key === 'permission') return signal('you', 'Allow', ask?.what, ask?.at || st.since);
    if (st.key === 'question') return signal('you', 'Answer', ask?.questions?.[0]?.question || ask?.what, ask?.at || st.since);
    if (st.needs) return signal('you', 'Needs you', NEEDS[st.needsKind], st.since);
    if (st.key === 'error' || st.open === 'failed') return signal('failed', 'Failed', cl.lastMessage, ended, { read: st.key !== 'error' });
    if (st.key === 'limit') return signal('limit', 'Limit', cl.limitText, st.since);
    if (st.open === 'question') return signal('question', 'Question', st.asks, ended, { read: true });
    if (st.asks && (st.key === 'done' || behind)) return signal('question', 'Question', st.asks, ended, { read: dim });
    if (st.key === 'done' && !dim) return signal('done', 'Done', cl.lastMessage, ended);
    if (st.key === 'working' && st.stale) return signal('quiet', 'No signal', cl.lastPrompt, st.heardAt);
    if (st.key === 'working' && st.quietSince) return signal('quiet', 'Quiet', cl.lastPrompt, st.quietSince);
    if (st.key === 'working') return signal('working', '', cl.lastPrompt, st.since, { long: 'Working' });
    if (behind) {
      const { word, long } = backgroundWords(st);
      return signal('background', word, cl.lastMessage, st.since, { long });
    }
    return signal('rest', '', claude ? restText(cl) : '', claude && !neverUsed(cl) ? ended : null);
  }

  function spanOf(ms) {
    const s = Math.floor(Math.max(0, ms) / 1000), m = Math.floor(s / 60), h = Math.floor(m / 60);
    return { s, m, h, d: Math.floor(h / 24), rest: m % 60, padded: String(m % 60).padStart(2, '0') };
  }
  function spanText(ms) {
    if (!(ms >= 0)) return '';
    const { s, m, h, d, padded } = spanOf(ms);
    return s < 60 ? `${s}s` : m < 60 ? `${m}m` : h < 24 ? `${h}h ${padded}m` : `${d}d`;
  }
  function spanRow(ms, whole) {
    const { s, m, h, d, padded } = spanOf(ms);
    return s < 60 ? `${s} s` : m < 60 ? `${m} min` : h < 24 ? whole ? `${h} h ${padded} min` : `${h} h` : counted(d, 'day');
  }
  function spanSpoken(ms, whole) {
    const { s, m, h, d, rest } = spanOf(ms);
    return s < 60 ? counted(s, 'second') : m < 60 ? counted(m, 'minute') : h < 24 ? counted(h, 'hour') + (whole && rest ? ` ${counted(rest, 'minute')}` : '') : counted(d, 'day');
  }

  function signalTitle(sig, now, load) {
    const word = sig.long.toLowerCase().replace(/ · /g, ', '), span = sig.since ? spanSpoken(now - sig.since, sig.going) : '';
    const state = sig.id === 'rest' ? (span ? `${span} ago` : sig.detail.toLowerCase())
      : sig.id === 'you' ? word + (span && `, waiting for ${span}`)
      : word + (span && (sig.going ? ` for ${span}` : ` ${span} ago`));
    return [state, !sig.fill && !sig.dim && 'read', sig.dim && 'snoozed', load?.chip && `using ${load.pct} percent of the CPU`].filter(Boolean).join(', ');
  }

  const loadText = (load, narrow) => load?.chip ? `${narrow ? '' : 'CPU '}${load.pct}%` : '';
  const topText = ({ top, n }) => top ? top + (n > 1 ? ` ×${n}` : '') : '';

  function cpuLine(cpuBy) {
    if (!cpuBy) return '';
    const { used, chats, other } = cpuBy;
    if (!chats.length) return `${used}% used, no chat is busy: ${other.top || 'many small processes'}`;
    const [first, ...rest] = chats.map(chat => `${chat.title} ${chat.pct}%`), top = topText(chats[0]);
    const parts = [first + (top && ` (${top})`), ...rest];
    if (chats.reduce((sum, chat) => sum + chat.pct, 0) * 2 < used) parts.push(`not a chat ${other.pct}%${other.top ? ` (${other.top.replace(/ \d+%/g, '')})` : ''}`);
    return `${used}% used: ${parts.join(', ')}`;
  }

  function glanceOf(claude, load, glance, now) {
    const sig = signalOf(claude), cl = claude || {}, st = cl.status || {}, rows = [];
    const row = (label, text, kind = 'plain') => { if (text) rows.push({ label, text, kind }); };
    const since = (at, whole = true) => at ? spanRow(now - at, whole) : '';
    const ago = at => at ? `${since(at, false)} ago` : '';
    const named = (names, count) => names?.length ? names.join(' · ') : count ? `${count} running` : '';
    const nowRow = () => row('Now', [glance?.now, glance?.now && since(glance.nowAt)].filter(Boolean).join(' · '), 'big');
    const before = () => row('Before', glance?.steps.join(' · '), 'steps');
    const agents = kind => row('Agents', named(glance?.agents, st.agents), kind);
    const commands = kind => row('Commands', glance?.commands.map(c => [c.what, since(c.at)].filter(Boolean).join(' · ')).join(', ') || named(null, st.commands), kind);
    const cpu = () => row('CPU', load?.pct >= 5 ? [`${load.pct}% of the machine`, topText(load)].filter(Boolean).join(' · ') : '');
    const turn = () => row('Turn', since(glance?.turnAt || st.since));
    const endedRow = after => row('Ended', sig.since ? ago(sig.since) + after : '');
    const took = glance?.turnAt && sig.since > glance.turnAt ? `, after ${spanRow(sig.since - glance.turnAt, true)}` : '';

    if (sig.id === 'you') {
      row(...{ Allow: ['Wants', sig.detail], Answer: ['Asks', sig.detail], 'Needs you': ['Needs', NEEDS_ROW[st.needsKind]] }[sig.word], 'big');
      if ((st.key === 'working' || cl.ask?.async) && glance?.now) row('Now', `Still working: ${glance.now}`);
      row('Waiting', sig.since ? `for you, ${since(sig.since)}` : 'for you');
      before();
      cpu();
    } else if (sig.id === 'failed') {
      row('Error', cl.lastMessage, 'big');
      endedRow(took);
      cpu();
    } else if (sig.id === 'limit') {
      row('Limit', cl.limitText, 'big');
      row('Stopped', [ago(sig.since), cl.lastTool && `in the middle of: ${cl.lastTool}`].filter(Boolean).join(', '));
      cpu();
    } else if (sig.id === 'question') {
      row('Asks', st.asks, 'big');
      if (cl.lastMessage !== st.asks) row('Said', cl.lastMessage);
      agents();
      commands();
      endedRow(st.open === 'question' ? ' · you read it, no reply yet' : '');
      cpu();
    } else if (sig.id === 'done') {
      row('Said', cl.lastMessage, 'big');
      endedRow(took);
      cpu();
    } else if (sig.id === 'working') {
      if (glance && !glance.now && glance.turnAt) row('Now', 'Writing', 'big');
      else nowRow();
      before();
      agents();
      commands();
      cpu();
      turn();
    } else if (sig.word === 'No signal') {
      const doing = glance?.now || cl.lastTool;
      row('Signal', `The chat process has not answered${sig.since ? ` for ${since(sig.since)}` : ''}.${doing ? ` Last seen working on: ${doing}` : ''}`, 'warn');
      cpu();
    } else if (sig.id === 'quiet') {
      nowRow();
      row('Quiet', `No output for ${since(sig.since)}${load === null || load?.pct < 5 ? ' and almost no CPU' : ''}. It may be stuck, or waiting on something slow.`, 'warn');
      if (load === null) row('CPU', 'under 1%');
      else cpu();
      turn();
    } else if (sig.id === 'background') {
      agents('big');
      commands(rows.length ? 'plain' : 'big');
      cpu();
      row('Said', cl.lastMessage);
    } else if (claude && neverUsed(cl)) {
      row('', 'New chat. Nothing sent yet.');
    } else {
      const servers = glance?.servers.map(s => s.port ? `${s.what} on :${s.port}` : s.what).join(', ');
      row('Servers', servers || st.servers ? [`${st.servers || glance.servers.length} running`, servers].filter(Boolean).join(' · ') : '', 'big');
      cpu();
      row('Said', cl.lastMessage);
      endedRow('');
    }
    return { sig, rows };
  }

  function rollupOf(claudes) {
    const out = { you: 0, fresh: 0, machine: 0, open: 0 };
    for (const { id, counts, fill, dim } of claudes.map(signalOf)) {
      if (counts) out.you++;
      else if (id === 'done') out.fresh++;
      else if (['working', 'quiet', 'background'].includes(id)) out.machine++;
      else if (!fill && !dim) out.open++;
    }
    return out;
  }

  function holdSignal(prev, next, now) {
    const held = prev?.sig.id === 'working' && ['background', 'rest'].includes(next.id) && now - prev.at < HOLD_MS;
    return held ? prev.sig : next;
  }

  return { SIGNALS, SEEN_DWELL_MS, HOLD_MS, GLANCE_OPEN_MS, GLANCE_WARM_MS, GLANCE_CLOSE_MS, GLANCE_POLL_MS, signalOf, glanceOf, rollupOf, spanText, signalTitle, loadText, cpuLine, holdSignal, workOf, MAKE_PLAN,planContinue, planUpdate, planClearing, planRunsIn, planRun, PACE_LEN, pace, toolLook, modelName, applyOps, visibleText, commandOf, showsWhole, changeText, networkText, wantOf, taskText, eventText, lastAnswer, opensAt, undelivered, SHOW_WIDTHS, fitShow, showOf, showHeight, showLine, trimLink, iconHost, linkOf, misnamed, pullCard, fileOf, fileAddress, isVideo, pictureText, pictureTile, pictureGrid, loginLive, signInUrl, codeProblem, signInCard, REASKS, reask, longChat, CONTINUE_FRESH };
})();
if (typeof module !== 'undefined') module.exports = SHARED_CHAT;
