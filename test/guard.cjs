'use strict';
// Tests for guard/guard.cjs with synthetic transcripts in the shape Claude Code writes.
// Run with `node test/guard.cjs`. No dependencies, no network.
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), { execFileSync } = require('node:child_process');
const guardPath = path.join(__dirname, '..', 'guard', 'guard.cjs');
const { hook, similar, checkKey } = require(guardPath);

let failed = 0, passed = 0;
function check(name, actual, expected) {
  const a = JSON.stringify(actual), e = JSON.stringify(expected);
  if (a === e) passed++;
  else { failed++; console.error(`FAIL ${name}\n  expected ${e}\n  actual   ${a}`); }
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'runtally-guard-'));
let n = 0;
function fresh() {
  const dir = path.join(tmp, String(++n));
  fs.mkdirSync(dir, { recursive: true });
  process.env.RUNTALLY_HOME = path.join(dir, 'home');
  delete process.env.RUNTALLY_LICENSE;
  return dir;
}
process.env.RUNTALLY_NOW = '2026-12-18T12:10:00.000Z';

const PROMPT = 'Run the unit tests in packages/api and report which ones fail.';
const at = m => `2026-12-18T12:${String(m).padStart(2, '0')}:00.000Z`;
const launch = (id, m, prompt = PROMPT) => ({ type: 'assistant', timestamp: at(m), sessionId: 's', message: { content: [{ type: 'tool_use', id, name: 'Agent', input: { description: 'api tests', prompt, subagent_type: 'general-purpose' } }] } });
const receipt = (id, m, agentId) => ({ type: 'user', timestamp: at(m), sessionId: 's', message: { content: [{ type: 'tool_result', tool_use_id: id, content: 'Async agent launched' }] }, toolUseResult: { isAsync: true, status: 'async_launched', agentId, outputFile: `/tmp/tasks/${agentId}.output` } });
const failure = (id, m) => ({ type: 'user', timestamp: at(m), message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: true, content: 'failed' }] }, toolUseResult: { status: 'failed' } });
const notice = (id, m, status = 'completed') => ({ type: 'queue-operation', operation: 'enqueue', timestamp: at(m), content: `<task-notification>\n<task-id>x</task-id>\n<tool-use-id>${id}</tool-use-id>\n<status>${status}</status>\n<usage><subagent_tokens>41200</subagent_tokens><tool_uses>6</tool_uses><duration_ms>90000</duration_ms></usage>\n</task-notification>` });
const sync = (id, m) => ({ type: 'user', timestamp: at(m), message: { content: [{ type: 'tool_result', tool_use_id: id, content: 'done' }] }, toolUseResult: { status: 'completed', totalTokens: 9000, totalToolUseCount: 3 } });

function session(dir, lines, children = {}) {
  const tp = path.join(dir, 'abc.jsonl');
  fs.writeFileSync(tp, lines.map(l => JSON.stringify(l)).join('\n') + '\n');
  for (const [agentId, { last, finished }] of Object.entries(children)) {
    const sub = path.join(dir, 'abc', 'subagents');
    fs.mkdirSync(sub, { recursive: true });
    fs.writeFileSync(path.join(sub, `agent-${agentId}.jsonl`), [
      { type: 'user', timestamp: at(last - 1), agentId, message: { content: PROMPT } },
      { type: 'assistant', timestamp: at(last - 1), agentId, message: { usage: { input_tokens: 10, output_tokens: 90, cache_creation_input_tokens: 900 }, content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: {} }] } },
      { type: 'user', timestamp: at(last), agentId, message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }] } },
    ].map(l => JSON.stringify(l)).join('\n') + '\n');
    if (finished !== undefined) fs.writeFileSync(path.join(sub, `agent-${agentId}.meta.json`), JSON.stringify({ finished }));
  }
  return tp;
}
const call = (tp, id = 'now', prompt = PROMPT, sid = 's') => hook(JSON.stringify({ hook_event_name: 'PreToolUse', session_id: sid, transcript_path: tp, tool_name: 'Agent', tool_use_id: id, tool_input: { description: 'api tests', prompt } }));
const decision = o => o?.hookSpecificOutput?.permissionDecision || null;
const reason = o => o?.hookSpecificOutput?.permissionDecisionReason || '';
const ledger = () => fs.readFileSync(path.join(process.env.RUNTALLY_HOME, 'ledger.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l));

// No earlier launch: nothing to say.
let d = fresh(), tp = session(d, [launch('now', 9)]);
check('first launch passes', call(tp), null);

// Completed earlier (task-notification): paused, with the earlier cost.
d = fresh(); tp = session(d, [launch('a', 1), receipt('a', 1, 'ag1'), notice('a', 4), launch('now', 9)]);
let out = call(tp);
check('completed repeat is denied', decision(out), 'deny');
check('completed reason says when and how much', /finished 6 min ago, 6 tool uses, ~41k tokens/.test(reason(out)), true);
check('reason points to the line', /transcript line 1 /.test(reason(out)), true);
check('user sees tokens kept', /~41k tokens kept \(free stop 1 of 3\)/.test(out.systemMessage), true);
check('ledger keeps counts only', ledger(), [{ at: '2026-12-18T12:10:00.000Z', action: 'stopped', state: 'completed', tokens: 41200, free: true }]);
check('ledger has no prompt or path', fs.readFileSync(path.join(process.env.RUNTALLY_HOME, 'ledger.jsonl'), 'utf8').includes('unit tests'), false);

// The next identical call goes through: Guard steps in only once.
check('second attempt is let through', call(tp, 'now2'), null);
check('release is logged', ledger()[1].action, 'released');
check('another session is not affected by the release', decision(call(tp, 'now3', PROMPT, 'other')), 'deny');

// Still running: the child log moved in the last 15 minutes.
d = fresh(); tp = session(d, [launch('a', 1), receipt('a', 1, 'ag1'), launch('now', 9)], { ag1: { last: 8 } });
out = call(tp);
check('running repeat is denied', decision(out), 'deny');
check('running reason', /still running: last activity 2 min ago, 1 tool result so far/.test(reason(out)), true);
check('running points to the output file', reason(out).includes('/tmp/tasks/ag1.output'), true);
check('no token claim for a running copy', /tokens kept/.test(out.systemMessage), false);

// Finished according to its meta file, without a notification yet.
d = fresh(); tp = session(d, [launch('a', 1), receipt('a', 1, 'ag1'), launch('now', 9)], { ag1: { last: 3, finished: true } });
check('finished child counts as completed', /finished 7 min ago/.test(reason(call(tp))), true);

// Got an ID, but the child is idle or missing.
d = fresh(); tp = session(d, [launch('a', 1), receipt('a', 1, 'ag1'), launch('now', 59)], { ag1: { last: 2 } });
process.env.RUNTALLY_NOW = '2026-12-18T12:59:00.000Z';
check('idle child is unconfirmed', /idle for 57 min/.test(reason(call(tp))), true);
process.env.RUNTALLY_NOW = '2026-12-18T12:10:00.000Z';
d = fresh(); tp = session(d, [launch('a', 1), receipt('a', 1, 'ag-missing'), launch('now', 9)]);
check('missing child is unconfirmed', /no child log exists/.test(reason(call(tp))), true);

// A failed launch is a fair reason to retry.
d = fresh(); tp = session(d, [launch('a', 1), failure('a', 1), launch('now', 9)]);
check('failed launch passes', call(tp), null);
d = fresh(); tp = session(d, [launch('a', 1), receipt('a', 1, 'ag1'), notice('a', 3, 'failed'), launch('now', 9)]);
check('failed agent passes', call(tp), null);

// Older synchronous agents return their result directly.
d = fresh(); tp = session(d, [launch('a', 1), sync('a', 2), launch('now', 9)]);
check('synchronous result counts as completed', /finished 8 min ago, 3 tool uses, ~9.0k tokens/.test(reason(call(tp))), true);

// Different tasks are left alone.
d = fresh(); tp = session(d, [launch('a', 1), receipt('a', 1, 'ag1'), notice('a', 4), launch('now', 9, 'Fix the lint errors')]);
check('different prompt passes', call(tp, 'now', 'Fix the lint errors'), null);
check('whitespace and case do not matter', similar('Run  the TESTS', 'run the tests'), true);
const long = 'Review the pull request for the payments service and list every endpoint whose validation changed since the last release';
check('a one-word edit of a long prompt matches', similar(long, long.replace('every', 'each')), true);
check('short prompts must match exactly', similar('run tests now', 'run tests later'), false);

// Free: three real stops, then report only.
d = fresh();
for (let i = 0; i < 4; i++) {
  tp = session(d, [launch('a', 1, PROMPT + i), receipt('a', 1, 'ag1'), notice('a', 4), launch('now', 9, PROMPT + i)]);
  out = call(tp, 'now', PROMPT + i);
}
check('fourth free repeat is not paused', decision(out), null);
check('fourth free repeat is reported', /Guard Pro would have paused this repeat/.test(out.systemMessage), true);
check('third free stop says it was the last', ledger().filter(e => e.action === 'stopped').length, 3);

// Licence keys.
check('garbage key is refused', checkKey('RTG1.abc.def'), null);
const forged = 'RTG1.' + Buffer.from(JSON.stringify({ p: 'agents-pro', id: 'x' })).toString('base64url') + '.' + Buffer.alloc(64).toString('base64url');
check('forged key is refused', checkKey(forged), null);
process.env.RUNTALLY_LICENSE = forged;
check('a forged key does not unlock Pro', decision(out = call(tp, 'later', PROMPT + 3)), null);
delete process.env.RUNTALLY_LICENSE;

// Two identical calls in one message: neither is in the transcript yet.
d = fresh(); tp = session(d, []);
check('first parallel call passes', call(tp, 'p1'), null);
out = call(tp, 'p2');
check('second parallel call is denied', decision(out), 'deny');
check('parallel reason', /launched in the same message/.test(reason(out)), true);

// Ask mode.
d = fresh(); tp = session(d, [launch('a', 1), receipt('a', 1, 'ag1'), notice('a', 4), launch('now', 9)]);
fs.mkdirSync(process.env.RUNTALLY_HOME, { recursive: true });
fs.writeFileSync(path.join(process.env.RUNTALLY_HOME, 'config.json'), '{"onRepeat":"ask"}');
check('ask mode', decision(call(tp)), 'ask');

// SessionStart summary, at most once a day.
const start = () => hook(JSON.stringify({ hook_event_name: 'SessionStart', session_id: 'n', source: 'startup' }));
check('summary after a stop', start()?.systemMessage, 'RunTally Guard, last 7 days: paused 1 repeated agent launch (~41k tokens kept).');
check('summary only once a day', start(), null);
fresh();
check('no summary without events', start(), null);

// Never breaks a session.
check('garbage input', hook('not json'), null);
check('other tools', hook(JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'ls' } })), null);
check('missing transcript', call(path.join(tmp, 'nope.jsonl')), null);
const cli = input => execFileSync('node', [guardPath, 'hook'], { input, encoding: 'utf8', env: { ...process.env } });
check('cli hook prints nothing on garbage', cli('{oops'), '');

// Install keeps the user's other hooks and can be repeated.
d = fresh();
const sp = path.join(d, 'settings.json');
fs.writeFileSync(sp, JSON.stringify({ model: 'opus', hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'my-check' }] }] } }));
const run = (...a) => execFileSync('node', [guardPath, ...a, '--settings', sp], { encoding: 'utf8', stdio: 'pipe', env: { ...process.env } });
run('install'); run('install');
let s = JSON.parse(fs.readFileSync(sp, 'utf8'));
check('install keeps other settings', s.model, 'opus');
check('install keeps other hooks', s.hooks.PreToolUse[0].hooks[0].command, 'my-check');
check('install twice adds one entry', s.hooks.PreToolUse.length + s.hooks.SessionStart.length, 3);
check('install copies the script', fs.existsSync(path.join(process.env.RUNTALLY_HOME, 'guard.cjs')), true);
check('install backs up settings', fs.existsSync(sp + '.runtally-backup'), true);
run('uninstall');
s = JSON.parse(fs.readFileSync(sp, 'utf8'));
check('uninstall removes only Guard', JSON.stringify(s.hooks), JSON.stringify({ PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'my-check' }] }] }));
check('activate refuses a bad key', (() => { try { run('activate', 'RTG1.x.y'); return 0; } catch (e) { return e.status; } })(), 2);

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`${passed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;
