'use strict';
// RunTally 1.1.0. A match always belongs to one file. No log content in output.
function checkTrace(text) {
  const calls = new Map(), sessions = new Set(), agents = new Set(), formats = new Set();
  const valid = s => typeof s === 'string' && s.length<=512 && !!s.trim();
  const known = /^(Bash|Read|Grep|Glob|Agent|Task|Write|Edit|WebSearch|WebFetch|PowerShell|StructuredOutput|spawn_agent|exec_command|write_stdin|apply_patch|wait_agent|send_message|shell|shell_command)$/;
  let invalid=0, line=0, count=0, truncated=false;
  const lines=text.split('\n'), last=lines.length;
  function add(family,isCall,id,name) {
    if(!valid(id)||isCall&&!valid(name)){invalid++;return}
    if(++count>100000) throw Error('Too many tool events');
    formats.add(family==='claude'?'Claude Code':'Codex');
    const key=family+'#'+id;
    let r=calls.get(key);
    if(!r){r={tool:'Other',start:null,end:null,repeated:false};calls.set(key,r)}
    if(isCall){
      if(r.start!==null)r.repeated=true;
      else {r.start=line;r.tool=known.test(name)?name:name.startsWith('mcp__')?'MCP':'Other'}
    } else if(r.end!==null)r.repeated=true;
    else r.end=line;
  }
  for(const raw of lines){
    ++line;
    if(raw.length>4*1024*1024 || line>250000)throw Error('Oversize trace');
    if(!raw.trim()) continue;
    let d;
    // A file without a final newline whose last line does not parse is a write in progress:
    // report it, but do not let it downgrade calls on complete lines.
    try{d=JSON.parse(raw)}catch{if(line===last)truncated=true;else invalid++;continue}
    if(!d||typeof d!=='object'||Array.isArray(d)){invalid++;continue}
    if(valid(d.sessionId)) sessions.add(d.sessionId);
    if(valid(d.agentId)) agents.add(d.agentId);
    const p=d.payload;
    if(d.type==='session_meta'&&valid(p?.id)) sessions.add(p.id);
    if(d.type==='response_item'){
      if(!p||typeof p.type!=='string'){invalid++;continue}
      const kind=p.type;
      if(['function_call','custom_tool_call'].includes(kind))add(kind,true,p.call_id,p.name);
      if(['function_call_output','custom_tool_call_output'].includes(kind))add(kind.slice(0,-7),false,p.call_id);
    }
    if(!['assistant','user'].includes(d.type))continue;
    const blocks=d.message?.content;
    if(typeof blocks==='string')continue;
    if(!Array.isArray(blocks)){invalid++;continue}
    for(const b of blocks){
      if(!b||typeof b.type!=='string'){invalid++;continue}
      if(b.type==='tool_use'&&d.type==='assistant')add('claude',true,b.id,b.name);
      else if(b.type==='tool_result'&&d.type==='user')add('claude',false,b.tool_use_id);
      else if(['tool_use','tool_result'].includes(b.type))invalid++;
    }
  }
  const mixed=sessions.size>1||agents.size>1||formats.size>1;
  const rows=[];
  for(const r of calls.values()){
    const reason=mixed?'mixed':r.repeated?'duplicate':r.start===null?'orphan':
      r.end!==null&&r.end<=r.start?'order':invalid?'partial':r.end===null?'missing':'paired';
    rows.push({tool:r.tool,start:r.start,end:r.end,status:['missing','paired'].includes(reason)?reason:'uncertain',reason});
  }
  return {format:formats.size===1?[...formats][0]:mixed?'Mixed':'Unknown',invalid,truncated,mixed,rows};
}
function exampleTrace(){
  const examples=[
    [{type:'assistant',message:{content:[{type:'tool_use',id:'a',name:'Read'}]}},
     {type:'user',message:{content:[{type:'tool_result',tool_use_id:'a'}]}},
     {type:'assistant',message:{content:[{type:'tool_use',id:'b',name:'Bash'}]}}],
    [{type:'response_item',payload:{type:'function_call',name:'exec_command',call_id:'abc'}},
     {type:'response_item',payload:{type:'function_call_output',call_id:'abc',output:'exit 1'}}],
    [{type:'assistant',message:{content:[{type:'tool_use',id:'c',name:'Grep'}]}},
     {type:'assistant',message:{content:[{type:'tool_use',id:'c',name:'Grep'}]}}]
  ];
  return examples.map(file=>checkTrace(file.map(o=>JSON.stringify(o)).join('\n')));
}
if(typeof module!=='undefined'){
  module.exports={checkTrace,exampleTrace};
  if(require.main===module){
    const fs=require('node:fs'), args=process.argv.slice(2);
    const usage='node missing.cjs --demo | FILE.jsonl [FILE.jsonl ...]\nReports per-file evidence in argument order. Missing does not mean stalled. No filenames or IDs in output.';
    const fail=msg=>{console.error(msg);process.exitCode=2};
    if(args.length===1&&args[0]==='--demo') console.log(JSON.stringify(exampleTrace(),null,2));
    else if(!args.length||args[0]==='--help'||args[0]==='-h')console.log(usage);
    else if(args.some(a=>a.startsWith('--')))fail('Unknown option. '+usage);
    else if(args.length>200)fail('Too many files: use up to 200.');
    else{
      // Errors name the argument position, never the path, to keep filenames out of output.
      let bytes=0, i=0;
      try{
        const results=args.map(f=>{
          ++i;
          if(!/\.jsonl$/i.test(f))throw Error('is not a .jsonl file');
          let stat;
          try{stat=fs.lstatSync(f)}catch{throw Error('was not found')}
          if(!stat.isFile())throw Error('is not a regular file (links and folders are skipped)');
          if((bytes+=stat.size)>48*1048576)throw Error('goes past the 48 MiB total');
          let text;
          try{text=new TextDecoder('utf-8',{fatal:true}).decode(fs.readFileSync(f))}catch{throw Error('is not valid UTF-8')}
          try{return checkTrace(text)}catch(e){throw Error('goes past the event limits ('+e.message+')')}
        });
        console.log(JSON.stringify(results,null,2));
      }catch(e){fail('File argument '+i+' '+(e.message||'could not be checked')+'.')}
    }
  }
}
