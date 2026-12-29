'use strict';
const SLOW_MS = 2 * 60e3;
const STUCK_MS = 10 * 60e3;
const FAILS = 3;
const FILES_MAX = 40;

const WORDS = {
  read: ['reading files', 'Read files'],
  edit: ['changing files', 'Changed files'],
  test: ['running the tests', 'Ran the tests'],
  build: ['checking that the code builds', 'Checked that the code builds'],
  save: ['saving its work in git', 'Saved its work in git'],
  install: ['installing packages', 'Installed packages'],
  web: ['looking something up on the web', 'Looked something up on the web'],
  agent: ['waiting for another agent', 'Gave work to another agent'],
  wait: ['waiting for something to finish', 'Waited for something to finish'],
  other: ['running a script or a program', 'Ran a script or a program'],
};

const LOOK = new Set(['cat', 'sed', 'grep', 'rg', 'ls', 'head', 'tail', 'wc', 'find', 'awk', 'cut', 'sort', 'uniq', 'tree', 'stat', 'file', 'diff', 'jq', 'nl', 'less', 'which', 'pwd', 'echo', 'printf', 'true', 'date', 'export', 'set']);
const SILENT = new Set(['echo', 'printf', 'true', 'date', 'export', 'set', 'pwd']);
const RANK = ['save', 'test', 'build', 'install', 'edit', 'web', 'wait', 'other', 'read'];
const FILE = /(?:^|[\s=:])((?:[\w@.~+-]*\/)*[\w@.+-]+\.(?:[cm]?[jt]sx?|json|jsonl|css|scss|html|md|ya?ml|toml|sh|py|rs|go|rb|php|java|kt|kts|swift|sql|txt|log|xml|gradle|plist|svg|png|jpe?g))(?=$|[\s:,);|&])/g;
const base = p => String(p || '').split('/').pop();

function kindOfPart(part) {
  const s = part.trim().replace(/^for\s.*|^(?:done|fi)\b.*/, '').replace(/^(?:(?:do|then|else|if|while|until|!)\s+|[({\s]+)+/, '').replace(/^(?:[A-Za-z_]\w*=\S*\s+)+/, '').replace(/^(?:timeout\s+(?:-\S+\s+)*\S+|time|nohup|sudo|npx|bunx)\s+/, '');
  const first = s.split(/\s+/)[0], verb = base(first);
  if (!verb || verb === 'cd' || /^[A-Za-z_]\w*=/.test(first)) return null;
  if (/^git\s+(?:-C\s+\S+\s+)?(?:commit|push|add|merge|rebase|cherry-pick)\b/.test(s)) return 'save';
  if (verb === 'git') return 'read';
  if (verb === 'tee' || verb === 'sed' && /\s-\w*i/.test(s) || LOOK.has(verb) && /(?:^|[^\d&>])>{1,2}\s*(?!\/dev\/null|&|>)\S/.test(s)) return 'edit';
  if (SILENT.has(verb)) return null;
  if (LOOK.has(verb)) return 'read';
  if (/^(?:mv|cp|rm|mkdir|touch|chmod|patch)$/.test(verb)) return 'edit';
  if (/^(?:npm|pnpm|yarn|bun|pip3?)\s+(?:install|ci|i|add)\b/.test(s)) return 'install';
  if (/^(?:jest|vitest|pytest|playwright|gate\.sh|check\.sh)$/.test(verb) || /(?:^|\s)(?:--test|test(?::\S+)?|jest|vitest|pytest)(?=\s|$)/.test(s)) return 'test';
  if (/^(?:tsc|eslint|make|build\.sh)$/.test(verb) || /(?:^|\s)(?:--check|build|lint|typecheck|tsc|eslint)(?=\s|$)/.test(s)) return 'build';
  if (/^(?:curl|wget|ghx?)$/.test(verb)) return 'web';
  if (verb === 'sleep' || verb === 'wait') return 'wait';
  return 'other';
}

function ofCommand(input) {
  const raw = String(input.command || '');
  const cmd = raw.replace(/<<-?\s*(['"]?)(\w+)\1([^\n]*)\n[\s\S]*?\n\s*\2(?=\n|$)/g, '$3').replace(/\\\n/g, ' ').replace(/"(?:\\.|[^"\\])*"|'[^']*'/g, 'Q');
  const kinds = cmd.split(/&&|\|\||[;|\n]/).map(kindOfPart).filter(Boolean);
  if (/<<[\s\S]*(?:\.write(?:_text)?\(|writeFileSync\()/.test(raw)) kinds.push('edit');
  const kind =RANK.find(k => kinds.includes(k)) || 'other';
  const files = kind === 'read' || kind === 'edit' ? [...cmd.matchAll(FILE)].map(m => base(m[1])) : [];
  return { kind, files, note: String(input.description || '') };
}

function stepOf(name, input) {
  input = input || {};
  const file = input.file_path || input.notebook_path;
  switch (name) {
    case 'Bash': case 'PowerShell': return ofCommand(input);
    case 'Read': return { kind: 'read', files: file ? [base(file)] : [], note: '' };
    case 'Grep': case 'Glob': return { kind: 'read', files: [], note: '' };
    case 'Edit': case 'MultiEdit': case 'Write': case 'NotebookEdit': return { kind: 'edit', files: file ? [base(file)] : [], note: '' };
    case 'WebFetch': case 'WebSearch': { let note = input.query || ''; try { note = new URL(input.url).host; } catch {} return { kind: 'web', files: [], note }; }
    case 'Agent': case 'Task': return { kind: 'agent', files: [], note: input.description || '' };
    default: return { kind: 'other', files: [], note: '' };
  }
}

function groupSteps(steps) {
  const out = [];
  for (const s of steps) {
    if (s.k === 'text') { out.push({ k: 'text', text: s.text }); continue; }
    let g = out.at(-1);
    if (!g || g.k !== 'do' || g.kind !== s.kind) { g = { k: 'do', kind: s.kind, count: 0, files: [], notes: [] }; out.push(g); }
    g.count++;
    g.failed = !!s.failed;
    g.open = !!s.open;
    g.label = g.open ? WORDS[s.kind][0].replace(/^./, c => c.toUpperCase()) : WORDS[s.kind][1];
    for (const f of s.files) if (!g.files.includes(f) && g.files.length < FILES_MAX) g.files.push(f);
    if (s.note && !g.notes.includes(s.note)) g.notes.push(s.note);
  }
  return out;
}

const span = ms => { const m = Math.max(1, Math.round(ms / 60e3)); return m < 60 ? m + ' min' : Math.floor(m / 60) + ' h' + (m % 60 ? ' ' + m % 60 + ' min' : ''); };

function statusOf({ done, quiet, open, step, fails }) {
  if (done) return { state: 'done', text: 'Finished' };
  const doing = step ? WORDS[step.kind][0] + (step.files.length ? ': ' + step.files.slice(0, 2).join(', ') : '') : 'reading its task';
  if (quiet >= STUCK_MS) return { state: 'stuck', text: `No sign of life for ${span(quiet)}. It is stuck or was stopped. Last seen ${doing}` };
  if (fails >= FAILS) return { state: 'slow', text: `Having trouble: the last ${fails} steps failed. Now ${doing}` };
  if (quiet >= SLOW_MS) return { state: 'slow', text: open ? `One step has been running for ${span(quiet)}: ${doing}` : `Quiet for ${span(quiet)}, probably thinking` };
  return { state: 'working', text: open || !step ? `Working: ${doing}` : 'Working: thinking about the next step' };
}

module.exports = { stepOf, groupSteps, statusOf };
