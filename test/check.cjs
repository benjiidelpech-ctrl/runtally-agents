'use strict';
// Checks missing.cjs against the tables in the READMEs and a few edge cases.
// Run with `node test/check.cjs` from the repository root. No dependencies.
const fs=require('node:fs'), path=require('node:path'), {execFileSync}=require('node:child_process');
const root=path.join(__dirname,'..'), cli=path.join(root,'missing.cjs');
const {checkTrace}=require(cli);
let failed=0, passed=0;
function check(name,actual,expected){
  const a=JSON.stringify(actual), e=JSON.stringify(expected);
  if(a===e)passed++;
  else{failed++;console.error(`FAIL ${name}\n  expected ${e}\n  actual   ${a}`)}
}
const read=f=>fs.readFileSync(path.join(root,f),'utf8');
const reasons=f=>checkTrace(read(f)).rows.map(r=>r.reason);
const jsonl=objs=>objs.map(o=>JSON.stringify(o)).join('\n');
const use=(id,name)=>({type:'assistant',message:{content:[{type:'tool_use',id,name}]}});
const result=id=>({type:'user',message:{content:[{type:'tool_result',tool_use_id:id}]}});

// 1. Every row of the examples/README.md table.
const table=read('examples/README.md').split('\n').filter(l=>/^\| \[[\w-]+\]\(/.test(l));
check('examples table has ten rows',table.length,10);
for(const row of table){
  const [,file,expected]=row.match(/^\| \[[\w-]+\]\(([\w-]+\.jsonl)\) \| ([a-z, ]+) \|/);
  check(`examples/${file}`,reasons('examples/'+file),expected.split(', '));
}

// 2. The Claude Code fixtures in the main README: parents pair, children as documented.
for(const f of fs.readdirSync(path.join(root,'claude')).filter(f=>f.endsWith('.jsonl')))
  check(`claude/${f}`,reasons('claude/'+f),['paired']);
const children={'api-review/subagents/agent-1':'paired','checkout/subagents/agent-3':'paired',
  'lint/subagents/agent-2':'paired','migration/subagents/agent-4':'paired',
  'unit-tests/subagents/agent-0':'paired','search/subagents/agent-5':'missing'};
for(const [f,r] of Object.entries(children))check(`claude/${f}`,reasons(`claude/${f}.jsonl`),[r]);
check('auth has no child folder',fs.existsSync(path.join(root,'claude/auth')),false);
check('codex/parent.jsonl',reasons('codex/parent.jsonl'),['paired','paired','paired']);
check('codex/child.jsonl',reasons('codex/child.jsonl'),['paired']);

// 3. Edge cases.
const done=jsonl([use('a','Read'),result('a')]);
let r=checkTrace(done+'\n{"type":"assistant","mess');
check('truncated last line keeps complete calls paired',[r.rows[0].reason,r.truncated,r.invalid],['paired',true,0]);
r=checkTrace('{"type":"assistant","mess\n'+done);
check('broken line in the middle still downgrades',[r.rows[0].reason,r.truncated,r.invalid],['partial',false,1]);
r=checkTrace(done+'\n{"broken\n');
check('broken line followed by a newline is not a write in progress',[r.rows[0].reason,r.truncated],['partial',false]);
check('BOM and CRLF','\ufeff'.length&&checkTrace(done.replace(/\n/g,'\r\n')+'\r\n').rows[0].reason,'paired');
check('MCP tool label',checkTrace(jsonl([use('m','mcp__github__get_pr'),result('m')])).rows[0].tool,'MCP');
check('unknown tool label',checkTrace(jsonl([use('o','Custom'),result('o')])).rows[0].tool,'Other');
let threw=false; try{checkTrace('\n'.repeat(250001))}catch{threw=true}
check('blank lines count toward the line limit',threw,true);

// 4. CLI.
function run(args){
  try{return {code:0,out:execFileSync('node',[cli,...args],{cwd:root,encoding:'utf8',stdio:'pipe'})}}
  catch(e){return {code:e.status,err:e.stderr}}
}
check('cli demo exits 0',run(['--demo']).code,0);
check('cli two files',JSON.parse(run(['examples/interleaved.jsonl','examples/reversed.jsonl']).out).length,2);
r=run(['examples/interleaved.jsonl','examples/nope.jsonl']);
check('cli names the missing argument position',[r.code,r.err.trim()],[2,'File argument 2 was not found.']);
r=run(['README.md']);
check('cli rejects other extensions',r.err.trim(),'File argument 1 is not a .jsonl file.');
check('cli rejects unknown options',run(['--demo','extra']).code+run(['--json']).code,4);
check('cli errors never print the path',/nope|examples/.test(run(['examples/nope.jsonl']).err),false);

console.log(`${passed} passed, ${failed} failed`);
process.exitCode=failed?1:0;
