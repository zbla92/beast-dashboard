'use strict';
const { posix } = require('path');

const UNKNOWN = '\0', HOME = '/Users/\x01';
const DELETERS = new Set(['rm', 'grm', 'srm', 'shred', 'rmdir', 'unlink', 'trash']);
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh']);
const WRAPPERS = new Set(['sudo', 'doas', 'env', 'command', 'builtin', 'exec', 'nohup', 'nice', 'time', 'timeout', 'gtimeout', 'caffeinate', 'xcrun', 'arch']);
const OPENS = new Set(['if', 'while', 'until', 'for', 'select', 'case']), CLOSES = new Set(['fi', 'done', 'esac']);
const KEYWORDS = new Set(['if', 'then', 'else', 'elif', 'fi', 'while', 'until', 'do', 'done', 'esac', '{', '}', '!']);
const WRAPPER_VALUE = /^(-[ugsC]|--?sdk|--(user|group|signal|chdir|unset))$/;
const XARGS_VALUE = /^-[nPILJsdERSa]$/;
const RSYNC_VALUE = /^(-[a-zA-Z]*[efBTM]|--(rsh|exclude|include|exclude-from|include-from|files-from|filter|block-size|temp-dir|compare-dest|copy-dest|link-dest|backup-dir|suffix|bwlimit|timeout|contimeout|port|log-file|log-file-format|password-file|out-format|max-size|min-size|max-delete|chmod|chown|rsync-path|partial-dir|remote-option|modify-window|iconv|address|sockopts|protocol|info|debug|compress-level|skip-compress))$/;
const DECLARE = new Set(['export', 'local', 'declare', 'typeset', 'readonly']);
const ASSIGN = /^([A-Za-z_]\w*)(\+?)=([^]*)$/;
const TEMP = /^(\/private)?\/(tmp|var\/tmp|var\/folders)\/./;
const DERIVED = `${HOME}/Library/Developer/Xcode/DerivedData`;

const baseOf = w => posix.basename(w.t);
const within = (p, dir) => p === dir || p.startsWith(`${dir}/`);
const shown = p => p.replaceAll(HOME, '~');
const clone = st => ({ ...st, vars: new Map(st.vars) });
const commandIn = (args, takesValue) => {
  const at = args.findIndex((w, i) => !/^-./.test(w.t) && !ASSIGN.test(w.t) && !/^\d+(\.\d+)?[smhd]?$/.test(w.t) && !(i && takesValue.test(args[i - 1].t)));
  return at < 0 ? [] : args.slice(at);
};
const operands = args => {
  const end = args.findIndex(w => w.t === '--');
  return end < 0 ? args.filter(w => !/^-./.test(w.t)) : [...args.slice(0, end).filter(w => !/^-./.test(w.t)), ...args.slice(end + 1)];
};

function resolve(t, cwd) {
  if (t.includes(UNKNOWN) || (!t.startsWith('/') && cwd === null)) return null;
  const p = posix.resolve('/', cwd || '/', t);
  return p.replace(/^\/Users\/(?!Shared(\/|$))[^/]+/, HOME);
}

function braces(w) {
  const m = w.open ? /^([^]*?)\{([^{}]*,[^{}]*)\}([^]*)$/.exec(w.t) : null;
  return m ? m[2].split(',').flatMap(x => braces({ ...w, t: m[1] + x + m[3] })) : [w];
}

function deletesOutside(argv, copyDir, startDir = copyDir) {
  const found = new Set();
  const copy = copyDir ? posix.join(HOME, copyDir) : null;
  const free = p => p !== null && ((copy !== null && within(p, copy)) || TEMP.test(p) || within(p, DERIVED));
  const add = text => found.add(shown(text).replaceAll(UNKNOWN, '…'));
  const check = (w, cwd) => {
    const p = resolve(w.t, cwd);
    if (!free(p)) add(p === null ? w.raw : p);
  };

  function assign(st, t) {
    const [, name, more, value] = ASSIGN.exec(t);
    const maybe = (st.depth > 0 || st.chained) && st.vars.has(name) && st.vars.get(name) !== value;
    st.vars.set(name, more || maybe ? UNKNOWN : value);
  }

  function runFind(args, st) {
    const from = args.findIndex(w => !/^-[HLPEXdsx]+$/.test(w.t));
    const rest = from < 0 ? [] : args.slice(from);
    const to = rest.findIndex(w => /^(-.|[(!]$)/.test(w.t));
    const roots = to === 0 || !rest.length ? [{ t: '.', raw: '.' }] : rest.slice(0, to < 0 ? undefined : to);
    if (rest.some(w => w.t === '-delete')) for (const r of roots) check(r, st.cwd);
    rest.forEach((w, at) => {
      if (!/^-(exec|ok)(dir)?$/.test(w.t)) return;
      const end = rest.findIndex((x, i) => i > at && (x.t === ';' || x.t === '+'));
      const inner = rest.slice(at + 1, end < 0 ? undefined : end);
      for (const r of roots) run(inner.map(x => x.t === '{}' ? r : x.t.includes('{}') ? { ...x, t: x.t.replaceAll('{}', () => r.t) } : x), clone(st));
    });
    return roots;
  }

  function runGit(args, st) {
    let cwd = st.cwd, i = 0;
    for (; i < args.length && args[i].t.startsWith('-'); i++) {
      const t = args[i].t;
      if (t === '-C' || t === '--work-tree') { const w = args[++i]; cwd = w ? resolve(w.t, cwd) : cwd; }
      else if (t.startsWith('--work-tree=')) cwd = resolve(t.slice(12), cwd);
      else if (t === '-c' || t === '--git-dir') i++;
    }
    const rest = args.slice(i + 1);
    if (args[i]?.t === 'worktree' && rest[0]?.t === 'remove') { for (const w of operands(rest.slice(1))) check(w, cwd); return; }
    if (args[i]?.t !== 'clean' || rest.some(w => w.t === '--dry-run' || /^-[dfiqxX]*n[dfiqxXn]*$/.test(w.t))) return;
    if (!free(cwd)) add(cwd === null ? `git ${args.map(w => w.raw).join(' ')}` : cwd);
  }

  function run(all, st, piped) {
    let words = all;
    while (words.length && (KEYWORDS.has(words[0].t) || OPENS.has(words[0].t))) {
      st.depth += OPENS.has(words[0].t) ? 1 : CLOSES.has(words[0].t) ? -1 : 0;
      if (!KEYWORDS.has(words[0].t)) break;
      words = words.slice(1);
    }
    if (words[0]?.t === 'function') return run(words.slice(2), st, piped);
    while (words.length && ASSIGN.test(words[0].t)) { assign(st, words[0].t); words = words.slice(1); }
    if (!words.length) return;
    const name = baseOf(words[0]), args = words.slice(1);
    if (name === 'for' || name === 'select') {
      const values = args.slice(2);
      if (args.length) st.vars.set(args[0].t, values.length && values.every(w => free(resolve(w.t, st.cwd))) ? values[0].t : UNKNOWN);
    } else if (DECLARE.has(name)) { for (const w of args) if (ASSIGN.test(w.t)) assign(st, w.t); }
    else if (name === 'read') { for (const w of operands(args)) st.vars.set(w.t, UNKNOWN); }
    else if (name === 'cd' || name === 'pushd') {
      const to = operands(args)[0], was = st.cwd;
      st.cwd = to ? (to.t === '-' ? st.back : resolve(to.t, was)) : HOME;
      st.back = was;
      if (name === 'pushd') st.dirs = [...st.dirs, was];
      st.unsure = to?.t !== '-' && free(st.cwd) && !free(was);
    } else if (name === 'popd') { st.cwd = st.dirs.length ? st.dirs[st.dirs.length - 1] : null; st.dirs = st.dirs.slice(0, -1); }
    else if (DELETERS.has(name)) { for (const w of operands(args)) check(w, st.cwd); }
    else if (WRAPPERS.has(name)) {
      run(commandIn(args, WRAPPER_VALUE), clone(st), piped);
    } else if (name === 'xargs') {
      const inner = commandIn(args, XARGS_VALUE), raw = words.map(w => w.raw).join(' ');
      if (!inner.length) return;
      const options = args.slice(0, args.length - inner.length).map(w => w.t), at = options.findIndex(t => /^-[IJ]/.test(t));
      const mark = at < 0 ? null : options[at].slice(2) || options[at + 1] || '{}';
      const from = piped && /^g?find$/.test(baseOf(piped[0])) ? runFind(piped.slice(1), clone(st)) : [];
      const known = from.length && from.every(w => free(resolve(w.t, st.cwd))), before = new Set(found);
      for (const v of known ? from : [{ t: UNKNOWN, raw }]) run(mark ? inner.map(w => w.t.includes(mark) ? { t: w.t.replaceAll(mark, () => v.t), raw } : w) : [...inner, v], clone(st));
      const more = [...found].filter(x => !before.has(x));
      if (known || !more.length) return;
      for (const x of more) found.delete(x);
      add(raw);
    } else if (name === 'find' || name === 'gfind') runFind(args, st);
    else if (name === 'git') runGit(args, st);
    else if (name === 'rsync') {
      const list = operands(args.filter((w, i) => !(i && RSYNC_VALUE.test(args[i - 1].t)))), moves = args.some(w => w.t === '--remove-source-files');
      if (moves) for (const w of list.slice(0, -1)) check(w, st.cwd);
      if (args.some(w => /^--del(ete.*)?$/.test(w.t)) && list.length) {
        const to = list[list.length - 1];
        if (/^[^/]+:/.test(to.t)) add(to.raw); else check(to, st.cwd);
      }
    } else if (name === 'diskutil') {
      if (args.some(w => /^(erase|reformat|zero|random|secureErase|partitionDisk|delete)/i.test(w.t))) add(words.map(w => w.raw).join(' '));
    } else if (name === 'eval') scan(args.map(w => w.t).join(' '), st);
    else if (name === 'trap' && args.length) scan(args[0].t, clone(st));
    else if (SHELLS.has(name)) {
      const at = args.findIndex(w => /^-[a-zA-Z]*c[a-zA-Z]*$/.test(w.t));
      const script = at < 0 ? null : args.slice(at + 1).find(w => !/^[-+]/.test(w.t));
      if (script) scan(script.t, clone(st));
    }
  }

  function scan(s, state) {
    let i = 0;
    const strict = /\bset\s+-\w*e/.test(s);

    function expand(st) {
      if (s.startsWith('$((', i)) { const end = s.indexOf('))', i); i = end < 0 ? s.length : end + 2; return UNKNOWN; }
      if (s[i + 1] === '(') {
        const from = i += 2;
        list(clone(st), ')');
        const inner = s.slice(from, i - 1).trim();
        if (/^mktemp(\s+-d|\s+-t\s+[\w.-]+|\s+\/tmp\/[\w.-]+)*$/.test(inner)) return '/tmp/mktemp';
        if (inner === 'pwd') return st.cwd ?? UNKNOWN;
        return inner === 'git rev-parse --show-toplevel' && copy !== null && st.cwd !== null && within(st.cwd, copy) ? copy : UNKNOWN;
      }
      const m = /\$(?:\{([^}]*)\}|([A-Za-z_]\w*|[0-9@*#?$!-]))/y;
      m.lastIndex = i;
      const hit = m.exec(s);
      if (!hit) { i++; return '$'; }
      i = m.lastIndex;
      const name = (hit[1] ?? hit[2]).replace(/^([A-Za-z_]\w*):?-[^]*$/, '$1');
      return name === 'PWD' ? st.cwd ?? UNKNOWN : st.vars.get(name) ?? UNKNOWN;
    }

    function backtick(st) {
      const end = s.indexOf('`', i + 1), to = end < 0 ? s.length : end;
      scan(s.slice(i + 1, to), clone(st));
      i = to + 1;
      return UNKNOWN;
    }

    function list(st, close) {
      let words = [], word = null, from = 0, target = null, piped = null, last = [];
      const bodies = [], texts = [];
      const put = (t, at) => { if (!word) { word = { t: '', open: false }; from = at; } word.t += t; };
      const end = () => {
        if (!word) return;
        const w = { ...word, raw: s.slice(from, i) };
        word = null;
        if (target === null) words.push(...braces(w));
        else if (target === 'here') bodies.push(w.t);
        else if (target === 'text') texts.push(w.t);
        target = null;
      };
      const flush = op => {
        end();
        if (words.length) { run(words, st, piped); last = words; }
        for (const text of texts.splice(0)) if (last.some(w => SHELLS.has(baseOf(w)))) scan(text, clone(st));
        if (st.unsure && op !== '&&') {
          if (!strict && !(op === '||' && /^\|\|\s*(\{\s*)?(exit|return)\b/.test(s.slice(i)))) st.cwd = null;
          st.unsure = false;
        }
        st.chained = op === '&&' || op === '||';
        piped = op === '|' && words.length ? words : null;
        words = [];
      };
      const spread = (value, at) => value.split(/\s+/).forEach((part, n) => { if (n) end(); put(part, at); });
      const hereDocs = () => {
        for (const mark of bodies.splice(0)) {
          const lines = s.slice(i).split('\n'), at = lines.findIndex(l => l.trim() === mark);
          const body = lines.slice(0, at < 0 ? undefined : at).join('\n');
          i = at < 0 ? s.length : i + body.length + (at ? 1 : 0) + lines[at].length;
          if (last.some(w => SHELLS.has(baseOf(w)))) scan(body, clone(st));
        }
      };

      while (i < s.length) {
        const c = s[i], at = i;
        if (c === close) { flush(); i++; return; }
        if (c === '\\') { if (s[i + 1] !== '\n') put(s[i + 1] || '', at); i += 2; }
        else if (c === "'" || (c === '$' && s[i + 1] === "'")) {
          const open = c === '$' ? i + 1 : i, stop = s.indexOf("'", open + 1), to = stop < 0 ? s.length : stop, t = s.slice(open + 1, to);
          put(c === '$' && t.includes('\\') ? UNKNOWN : t, at);
          i = to + 1;
        } else if (c === '"') {
          put('', at);
          for (i++; i < s.length && s[i] !== '"';) {
            if (s[i] === '\\') { const n = s[i + 1] || ''; if (n !== '\n') put('$`"\\'.includes(n) ? n : `\\${n}`, at); i += 2; }
            else if (s[i] === '$') put(expand(st), at);
            else if (s[i] === '`') put(backtick(st), at);
            else put(s[i++], at);
          }
          i++;
        } else if (c === '$') spread(expand(st), at);
        else if (c === '`') spread(backtick(st), at);
        else if (c === '#' && !word) { const eol = s.indexOf('\n', i); i = eol < 0 ? s.length : eol; }
        else if (c === '\n') { flush(); i++; hereDocs(); }
        else if (/\s/.test(c)) { end(); i++; }
        else if (c === '<' || c === '>' || (c === '&' && s[i + 1] === '>')) {
          if (word && /^\d+$/.test(word.t)) word = null;
          end();
          const op = /^(&>>|&>|<<<|<<-|<<|>>|>&|<&|<>|>\||>|<)/.exec(s.slice(i, i + 3))[0];
          i += op.length;
          target = s[i] === '(' ? null : op === '<<' || op === '<<-' ? 'here' : op === '<<<' ? 'text' : 'file';
        } else if (c === ';' || c === '&' || c === '|') {
          const double = s[i + 1] === c;
          flush(double ? c + c : c);
          i += double || (c === '|' && s[i + 1] === '&') ? 2 : 1;
        } else if (c === '(') {
          if (word && word.t.endsWith('=')) put(UNKNOWN, at); else flush();
          i++;
          list(clone(st), ')');
        } else if (c === ')') { words = []; word = null; i++; }
        else if (c === '~' && (!word || /(^[A-Za-z_]\w*=|[{,])$/.test(word.t))) { put(/^~([/\s;&|)},]|$)/.test(s.slice(i, i + 2)) ? HOME : UNKNOWN, at); i++; }
        else { put(c, at); if (c === '{') word.open = true; i++; }
      }
      flush();
    }

    list(state, null);
  }

  run(argv.map(t => ({ t, raw: t })), { cwd: startDir ? posix.join(HOME, startDir) : HOME, back: null, dirs: [], depth: 0, chained: false, unsure: false, vars: new Map([['HOME', HOME], ['TMPDIR', '/var/folders/tmp']]) });
  return [...found];
}

module.exports = { deletesOutside };
