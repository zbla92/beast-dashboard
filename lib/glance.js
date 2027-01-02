'use strict';
const cut = (s, n) => { s = String(s ?? '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
const DOING = { Edit: 'Editing', Write: 'Writing', Read: 'Reading', NotebookEdit: 'Editing' };
const doing = (what, name) => /^(Bash|PowerShell)$/.test(name) && !/^[A-Z][a-z]/.test(what) ? `Running ${what}` : what.replace(/^(Edit|Write|Read|NotebookEdit)(?= \S)/, w => DOING[w]);

function nowOf({ state, lastTool, lastPrompt, lastEventAt }, chat, tools) {
  const tool = tools.find(t => !t.done);
  if (tool) return { now: cut(doing(String(tool.what ?? ''), tool.name), 80) || null, nowAt: tool.at || null };
  if (state !== 'working') return { now: null, nowAt: null };
  if (!chat && lastTool) return { now: cut(doing(lastTool), 80), nowAt: lastEventAt || null };
  return { now: /^\s*\/compact\b/.test(lastPrompt || '') ? 'Compacting the conversation' : null, nowAt: null };
}

function read(name, { info, live, ports = [] }) {
  const chat = info.mode === 'chat', heard = live && !live.stale ? live : null, turn = heard && heard.turn;
  const { agents = [], shells = [], servers = [] } = info.waitingOn || {};
  const tools = (turn && turn.tools) || [], port = servers.length === 1 && ports.length === 1 ? ports[0] : null;
  return {
    ...(chat && !heard ? { now: null, nowAt: null } : nowOf(info, chat, tools)),
    steps: tools.filter(t => t.done).slice(-3).reverse().map(t => cut(t.what, 60)),
    turnAt: (turn ? turn.startedAt : chat && info.state === 'working' ? null : info.askedAt) || null,
    agents: agents.slice(0, 5).map(t => cut(t.description, 60)),
    commands: shells.slice(0, 5).map(t => ({ what: cut(t.description, 60), at: t.startedAt || null })),
    servers: servers.slice(0, 5).map(t => ({ what: cut(t.description, 60), port })),
  };
}

module.exports = { read };
