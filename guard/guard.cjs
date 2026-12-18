#!/usr/bin/env node
'use strict';
// RunTally Guard 0.1.0. A Claude Code hook that stops a subagent task from being
// launched twice. Local only: no network, no telemetry. The ledger keeps counts and
// token totals, never prompts, paths or IDs.
//
//   node guard.cjs install          add the hooks to ~/.claude/settings.json
//   node guard.cjs report           what Guard caught, last 7 days and all time
//   node guard.cjs activate KEY     turn on Pro protection
//   node guard.cjs status | uninstall | hook (called by Claude Code)

const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), crypto = require('node:crypto');

const VERSION = '0.1.0';
const ACTIVE_MS = 15 * 60 * 1000;   // a child log idle for longer than this is no longer "running"
const FREE_SAVES = 3;               // real interventions before a free install switches to observe mode
const MAX_TRANSCRIPT = 64 * 1048576;
const PARALLEL_MS = 2 * 60 * 1000;  // two identical launches this close together are one repeat
const PUBLIC_KEY = 'MCowBQYDK2VwAyEAEcsLkaHTr+qpLnZOF/D8/5jMT/Yabe5VaA7N82xu7Bc=';
const BUY_URL = 'https://runtally-agents.bdelpech.chatgpt.site/subagents?src=guard#pro';

const home = () => process.env.RUNTALLY_HOME || path.join(os.homedir(), '.runtally');
const file = name => path.join(home(), name);
const now = () => (process.env.RUNTALLY_NOW ? Date.parse(process.env.RUNTALLY_NOW) : Date.now());

// ---------- reading Claude Code transcripts ----------

function readJsonl(p) {
  const out = [];
  let text;
  try {
    if (fs.statSync(p).size > MAX_TRANSCRIPT) return null;
    text = fs.readFileSync(p, 'utf8');
  } catch { return null; }
  let line = 0;
  for (const raw of text.split('\n')) {
    ++line;
    if (!raw.trim()) continue;
    try { const d = JSON.parse(raw); if (d && typeof d === 'object') out.push([line, d]); } catch { /* partial write */ }
  }
  return out;
}

const norm = s => (typeof s === 'string' ? s.toLowerCase().replace(/\s+/g, ' ').trim() : '');
const words = s => new Set(norm(s).split(/[^\p{L}\p{N}_./-]+/u).filter(w => w.length > 1));

function similar(a, b) {
  const na = norm(a), nb = norm(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  const A = words(a), B = words(b);
  if (A.size < 8 || B.size < 8) return false;
  let inter = 0;
  for (const w of A) if (B.has(w)) inter++;
  return inter / (A.size + B.size - inter) >= 0.85;
}

const tag = (s, t) => { const m = s.match(new RegExp(`<${t}>([\\s\\S]*?)</${t}>`)); return m ? m[1].trim() : null; };

function textsOf(d) {
  const out = [];
  if (typeof d.content === 'string') out.push(d.content);
  const c = d.message?.content;
  if (typeof c === 'string') out.push(c);
  else if (Array.isArray(c)) for (const b of c) if (b && typeof b.text === 'string') out.push(b.text);
  return out;
}

// Collect every Agent/Task launch of the parent session with what is known about it.
function launches(entries) {
  const calls = new Map();
  const ts = d => (typeof d.timestamp === 'string' ? Date.parse(d.timestamp) : NaN);
  for (const [line, d] of entries) {
    const c = d.message?.content;
    if (d.type === 'assistant' && Array.isArray(c)) {
      for (const b of c) {
        if (b?.type === 'tool_use' && (b.name === 'Agent' || b.name === 'Task') && typeof b.id === 'string' && !calls.has(b.id))
          calls.set(b.id, { id: b.id, line, at: ts(d), prompt: b.input?.prompt, description: b.input?.description, type: b.input?.subagent_type });
      }
    }
    if (d.type === 'user' && Array.isArray(c)) {
      for (const b of c) {
        const call = b?.type === 'tool_result' && calls.get(b.tool_use_id);
        if (call && !call.result) call.result = { line, at: ts(d), isError: b.is_error === true, info: d.toolUseResult && typeof d.toolUseResult === 'object' ? d.toolUseResult : {} };
      }
    }
    for (const t of textsOf(d)) {
      if (!t.includes('<task-notification>')) continue;
      const call = calls.get(tag(t, 'tool-use-id'));
      if (!call) continue;
      const usage = tag(t, 'usage') || '';
      call.notice = {
        line, at: ts(d), status: tag(t, 'status'), outputFile: tag(t, 'output-file'),
        tokens: Number(tag(usage, 'subagent_tokens')) || 0, tools: Number(tag(usage, 'tool_uses')) || 0,
      };
    }
  }
  return [...calls.values()];
}

function childLog(transcriptPath, agentId) {
  if (typeof agentId !== 'string' || !/^[\w-]{1,128}$/.test(agentId)) return null;
  const dir = path.join(transcriptPath.replace(/\.jsonl$/i, ''), 'subagents');
  const entries = readJsonl(path.join(dir, `agent-${agentId}.jsonl`));
  if (!entries) return null;
  let last = NaN, results = 0, tokens = 0, finished = false;
  for (const [, d] of entries) {
    const t = Date.parse(d.timestamp);
    if (!Number.isNaN(t) && !(t <= last)) last = t;
    const c = d.message?.content;
    if (d.type === 'user' && Array.isArray(c)) results += c.filter(b => b?.type === 'tool_result').length;
    const u = d.message?.usage;
    if (d.type === 'assistant' && u) tokens += (u.input_tokens || 0) + (u.output_tokens || 0) + (u.cache_creation_input_tokens || 0);
  }
  try { finished = JSON.parse(fs.readFileSync(path.join(dir, `agent-${agentId}.meta.json`), 'utf8')).finished === true; } catch { /* older versions */ }
  return { last, results, tokens, finished };
}

// What happened to an earlier launch: completed, running, unconfirmed or failed.
function assess(call, transcriptPath, t) {
  const r = call.result, n = call.notice;
  if (n) {
    if (n.status === 'completed') return { state: 'completed', at: n.at, tokens: n.tokens, tools: n.tools, outputFile: n.outputFile };
    return { state: 'failed' };
  }
  if (!r) return { state: 'running', pending: true, tokens: 0 };          // launched in parallel, no reply yet
  const info = r.info;
  if (r.isError || /fail|error|kill/i.test(String(info.status || ''))) return { state: 'failed' };
  const async = info.isAsync === true || info.status === 'async_launched';
  const child = childLog(transcriptPath, info.agentId);
  if (!async) return { state: 'completed', at: r.at, tokens: child?.tokens || Number(info.totalTokens) || 0, tools: child?.results || Number(info.totalToolUseCount) || 0 };
  const base = { tokens: child?.tokens || 0, tools: child?.results || 0, outputFile: typeof info.outputFile === 'string' ? info.outputFile : null };
  if (child?.finished) return { ...base, state: 'completed', at: child.last };
  if (child && t - child.last <= ACTIVE_MS) return { ...base, state: 'running', last: child.last };
  return { ...base, state: 'unconfirmed', last: child ? child.last : null, noChild: !child };
}

// ---------- state, ledger, license ----------

function readJson(p, fallback) { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return fallback; } }
function writeJson(p, v) { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, JSON.stringify(v, null, 2) + '\n'); }
function record(event) {
  fs.mkdirSync(home(), { recursive: true });
  fs.appendFileSync(file('ledger.jsonl'), JSON.stringify({ at: new Date(now()).toISOString(), ...event }) + '\n');
}
const hash = s => crypto.createHash('sha256').update(s).digest('hex').slice(0, 16);

function checkKey(key) {
  if (typeof key !== 'string') return null;
  const m = key.trim().match(/^RTG1\.([\w-]+)\.([\w-]+)$/);
  if (!m) return null;
  try {
    const pub = crypto.createPublicKey({ key: Buffer.from(PUBLIC_KEY, 'base64'), format: 'der', type: 'spki' });
    if (!crypto.verify(null, Buffer.from(m[1]), pub, Buffer.from(m[2], 'base64url'))) return null;
    const payload = JSON.parse(Buffer.from(m[1], 'base64url').toString('utf8'));
    return payload && payload.p === 'agents-pro' ? payload : null;
  } catch { return null; }
}
const license = () => checkKey(process.env.RUNTALLY_LICENSE) || checkKey(readJson(file('license.json'), {}).key);

// ---------- wording ----------

const k = n => (n >= 1000 ? `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}k` : String(n));
function ago(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  return s < 90 ? `${s} s` : s < 5400 ? `${Math.round(s / 60)} min` : `${Math.round(s / 3600)} h`;
}
function describe(a, t) {
  if (a.state === 'completed') return `It finished ${Number.isNaN(a.at) ? 'earlier' : ago(t - a.at) + ' ago'}${a.tools ? `, ${a.tools} tool use${a.tools > 1 ? 's' : ''}` : ''}${a.tokens ? `, ~${k(a.tokens)} tokens` : ''}.`;
  if (a.state === 'running') return a.pending ? 'It was launched alongside this call and has not replied yet.'
    : `It is still running: last activity ${ago(t - a.last)} ago, ${a.tools} tool result${a.tools === 1 ? '' : 's'} so far.`;
  return a.noChild ? 'It got an agent ID, but no child log exists for it.' : `It got an agent ID, but its log has been idle for ${ago(t - a.last)}.`;
}
function advice(a, call) {
  if (a.state === 'completed') return `Read its result in the task-notification for ${call.id} instead of relaunching.`;
  if (a.state === 'running') return `Wait for its task-notification${a.outputFile ? ` or read ${a.outputFile}` : ''}. Relaunching now would put two agents on the same task.`;
  return `Check ${a.outputFile || 'its child log'} before deciding. It may have stopped, or it may still be starting.`;
}

// Parallel calls from one message reach their hooks at the same moment, before either is in
// the transcript. Each launch claims its task with an exclusive file; a second claim finds it.
function claim(key, id, t) {
  const dir = file('inflight');
  fs.mkdirSync(dir, { recursive: true });
  const p = path.join(dir, key);
  try {
    fs.writeFileSync(p, JSON.stringify({ id, t }), { flag: 'wx' });
    return null;
  } catch (e) {
    if (e.code !== 'EEXIST') return null;
  }
  const prior = readJson(p, null);
  if (prior && prior.id !== id && t - prior.t < PARALLEL_MS) return prior;
  try { fs.writeFileSync(p, JSON.stringify({ id, t })); } catch { /* best effort */ }
  return null;
}
function sweep(t) {
  try {
    for (const f of fs.readdirSync(file('inflight'))) {
      const p = path.join(file('inflight'), f);
      if (t - fs.statSync(p).mtimeMs > 86400000) fs.unlinkSync(p);
    }
  } catch { /* nothing to sweep */ }
}

// ---------- the hook ----------

function preToolUse(input) {
  if (!['Agent', 'Task'].includes(input.tool_name) || typeof input.transcript_path !== 'string') return null;
  const prompt = input.tool_input?.prompt;
  if (!norm(prompt)) return null;
  const entries = readJsonl(input.transcript_path);
  if (!entries) return null;
  const t = now();
  const key = hash(`${input.session_id}\n${norm(prompt)}`);
  const twin = claim(key, String(input.tool_use_id || ''), t);
  if (Math.random() < 0.05) sweep(t);
  const earlier = launches(entries).filter(c => c.id !== input.tool_use_id && similar(c.prompt, prompt));
  let call = earlier[earlier.length - 1], a;
  if (call) a = assess(call, input.transcript_path, t);
  else if (twin) {
    call = { id: twin.id, line: '?', at: NaN, description: input.tool_input?.description };
    a = { state: 'running', pending: true, tokens: 0 };
  } else return null;
  if (a.state === 'failed') return null;                                // a failed launch is a fair reason to retry

  // Guard steps in once per repeated task. A second attempt after a warning goes through,
  // so Claude (or you) always keeps the last word.
  const state = readJson(file('state.json'), { warned: {}, freeSaves: 0, lastSummary: 0 });
  if (state.warned[key]) { record({ action: 'released', state: a.state }); return null; }

  const pro = !!license();
  const protect = pro || state.freeSaves < FREE_SAVES;
  const label = call.description ? `“${String(call.description).slice(0, 80)}”` : 'this task';
  const when = Number.isNaN(call.at) ? '' : ` at ${new Date(call.at).toISOString().slice(11, 16)} UTC`;
  const tokens = a.state === 'completed' ? a.tokens || 0 : 0;   // a running copy's final cost is not known yet

  state.warned[key] = t;
  const keys = Object.keys(state.warned);
  if (keys.length > 500) for (const old of keys.slice(0, keys.length - 500)) delete state.warned[old];

  if (!protect) {
    writeJson(file('state.json'), state);
    record({ action: 'observed', state: a.state, tokens });
    return { systemMessage: `RunTally Guard: ${label} repeats a task launched${when}. ${describe(a, t)} Guard Pro would have paused this repeat. Run: node ${JSON.stringify(path.join(home(), 'guard.cjs'))} report` };
  }
  if (!pro) state.freeSaves++;
  writeJson(file('state.json'), state);
  record({ action: 'stopped', state: a.state, tokens, free: !pro });

  const left = pro ? '' : state.freeSaves < FREE_SAVES ? ` (free stop ${state.freeSaves} of ${FREE_SAVES})` : ` (last of ${FREE_SAVES} free stops; Guard now only reports repeats)`;
  const mode = readJson(file('config.json'), {}).onRepeat === 'ask' ? 'ask' : 'deny';
  const where = call.line === '?' ? 'in the same message' : `on transcript line ${call.line}${when}`;
  const reason = `RunTally Guard: this Agent call repeats one launched ${where} (${label}). ${describe(a, t)} ${advice(a, call)} If a new run is still needed, call Agent again with the same prompt: Guard will let it through.`;
  return {
    systemMessage: `RunTally Guard paused a repeat of ${label}${tokens ? `, ~${k(tokens)} tokens kept` : ''}${left}.`,
    hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: mode, permissionDecisionReason: reason },
  };
}

function summary(days) {
  const since = now() - days * 86400000;
  const s = { stopped: 0, kept: 0, observed: 0, missed: 0, released: 0 };
  let text = '';
  try { text = fs.readFileSync(file('ledger.jsonl'), 'utf8'); } catch { /* none yet */ }
  for (const l of text.split('\n')) {
    let e; try { e = JSON.parse(l); } catch { continue; }
    if (!(Date.parse(e.at) >= since)) continue;
    if (e.action === 'stopped') { s.stopped++; s.kept += e.tokens || 0; }
    if (e.action === 'observed') { s.observed++; s.missed += e.tokens || 0; }
    if (e.action === 'released') s.released++;
  }
  return s;
}

function sessionStart() {
  const state = readJson(file('state.json'), { warned: {}, freeSaves: 0, lastSummary: 0 });
  if (now() - (state.lastSummary || 0) < 86400000) return null;
  const s = summary(7);
  if (!s.stopped && !s.observed) return null;
  state.lastSummary = now();
  writeJson(file('state.json'), state);
  const parts = [];
  if (s.stopped) parts.push(`paused ${s.stopped} repeated agent launch${s.stopped > 1 ? 'es' : ''}${s.kept ? ` (~${k(s.kept)} tokens kept)` : ''}`);
  if (s.observed) parts.push(`saw ${s.observed} more it did not stop${s.missed ? ` (~${k(s.missed)} tokens)` : ''}`);
  return { systemMessage: `RunTally Guard, last 7 days: ${parts.join('; ')}.` };
}

function hook(raw) {
  let input;
  try { input = JSON.parse(raw); } catch { return null; }
  if (!input || typeof input !== 'object') return null;
  if (input.hook_event_name === 'PreToolUse') return preToolUse(input);
  if (input.hook_event_name === 'SessionStart') return sessionStart();
  return null;
}

// ---------- install ----------

function settingsPath(args) {
  const i = args.indexOf('--settings');
  return i >= 0 && args[i + 1] ? path.resolve(args[i + 1]) : path.join(os.homedir(), '.claude', 'settings.json');
}
function stripGuard(settings) {
  const hooks = settings.hooks || {};
  for (const ev of Object.keys(hooks)) {
    if (!Array.isArray(hooks[ev])) continue;
    hooks[ev] = hooks[ev].map(g => ({ ...g, hooks: (g.hooks || []).filter(h => !String(h.command || '').includes('--runtally-guard')) }))
      .filter(g => g.hooks.length);
    if (!hooks[ev].length) delete hooks[ev];
  }
  settings.hooks = hooks;
  if (!Object.keys(hooks).length) delete settings.hooks;
  return settings;
}
function install(args) {
  const target = path.join(home(), 'guard.cjs');
  fs.mkdirSync(home(), { recursive: true });
  if (path.resolve(__filename) !== target) fs.copyFileSync(__filename, target);
  const sp = settingsPath(args);
  let settings = {};
  if (fs.existsSync(sp)) {
    try { settings = JSON.parse(fs.readFileSync(sp, 'utf8')); } catch { throw new Error(`${sp} is not valid JSON. Fix it, then run install again.`); }
    fs.copyFileSync(sp, `${sp}.runtally-backup`);
  }
  settings = stripGuard(settings);
  // The extra flag is ignored by the hook; it lets install and uninstall find these entries.
  const command = `node ${JSON.stringify(target)} hook --runtally-guard`;
  settings.hooks = settings.hooks || {};
  (settings.hooks.PreToolUse = settings.hooks.PreToolUse || []).push({ matcher: 'Agent|Task', hooks: [{ type: 'command', command, timeout: 10 }] });
  (settings.hooks.SessionStart = settings.hooks.SessionStart || []).push({ hooks: [{ type: 'command', command, timeout: 10 }] });
  writeJson(sp, settings);
  return `RunTally Guard ${VERSION} installed in ${sp}.\nIt runs before each Agent call in new Claude Code sessions. ${license() ? 'Pro protection is on.' : `Free: the first ${FREE_SAVES} repeats are paused, then Guard reports repeats without pausing them.`}`;
}
function uninstall(args) {
  const sp = settingsPath(args);
  if (!fs.existsSync(sp)) return 'Nothing to remove.';
  writeJson(sp, stripGuard(JSON.parse(fs.readFileSync(sp, 'utf8'))));
  return `RunTally Guard removed from ${sp}. Your ledger stays in ${home()}.`;
}

function report() {
  const w = summary(7), all = summary(36500), pro = !!license();
  const line = s => `  paused ${s.stopped} repeat${s.stopped === 1 ? '' : 's'}, ~${k(s.kept)} tokens kept` +
    (s.observed ? ` · seen but not paused: ${s.observed}, ~${k(s.missed)} tokens` : '') + (s.released ? ` · let through on request: ${s.released}` : '');
  const out = [`RunTally Guard ${VERSION} · ${pro ? 'Pro' : 'Free'}`, 'Last 7 days:', line(w), 'All time:', line(all)];
  if (!pro && all.observed) out.push('', `Guard Pro pauses every repeat, not just the first ${FREE_SAVES}: ${BUY_URL}`);
  out.push('', 'Token counts come from the earlier run of the same task. The ledger keeps no prompts, paths or IDs.');
  return out.join('\n');
}

// ---------- CLI ----------

function main() {
  const [cmd, ...args] = process.argv.slice(2);
  if (cmd === 'hook') {
    let raw = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', c => { raw += c; });
    process.stdin.on('end', () => {
      let out = null;
      try { out = hook(raw); } catch { out = null; }   // never break a Claude Code session
      if (out) process.stdout.write(JSON.stringify(out));
    });
    return;
  }
  try {
    if (cmd === 'install') console.log(install(args));
    else if (cmd === 'uninstall') console.log(uninstall(args));
    else if (cmd === 'report') console.log(report());
    else if (cmd === 'activate') {
      const payload = checkKey(args[0]);
      if (!payload) { console.error('That key is not valid. Paste the whole key, starting with RTG1.'); process.exitCode = 2; return; }
      writeJson(file('license.json'), { key: args[0].trim() });
      console.log('Guard Pro is on. Every repeated agent launch will be paused once.');
    } else if (cmd === 'status') console.log(`RunTally Guard ${VERSION} · ${license() ? 'Pro' : 'Free'} · data in ${home()}`);
    else console.log('node guard.cjs install | report | activate KEY | status | uninstall');
  } catch (e) { console.error(e.message); process.exitCode = 2; }
}

module.exports = { hook, launches, assess, similar, checkKey, summary };
if (require.main === module) main();
