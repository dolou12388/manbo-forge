import {readFileSync,writeFileSync,unlinkSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
import {relinkBunExecutable} from './relink-bun'
const executablePath=relinkBunExecutable(process.env.MANBO_RELINK_BUN)
const production=process.argv.includes('--production')
let entry='desktop/worker.ts'
if(production){
  const source=readFileSync(entry,'utf8')
  const re=/^[ \t]*\/\/ MANBO_DEV_ONLY_BEGIN[^\r\n]*\r?\n[\s\S]*?^[ \t]*\/\/ MANBO_DEV_ONLY_END[^\r\n]*\r?\n/gm
  if([...source.matchAll(re)].length!==3)throw Error('Worker development-only source boundary mismatch')
  const stripped=source.replace(re,'')
  if(stripped.includes('fixtureTransport')||stripped.includes('MANBO_DEV_ONLY_BEGIN')||stripped.includes('MANBO_DEV_ONLY_END'))throw Error('Worker fixture still referenced')
  entry='desktop/.manbo-package-worker-'+randomUUID()+'.ts'
  writeFileSync(entry,stripped,{flag:'wx',encoding:'utf8'})
}
try{
  const result=await Bun.build({
    entrypoints:[entry],
    ...(production?{define:{'process.env.MANBO_RUNTIME_TEST':'undefined'}}:{}),
    compile:{outfile:'build/agent.exe',autoloadDotenv:false,autoloadBunfig:false,...(executablePath?{executablePath}:{})},
    plugins:[{name:'omit-optional-claude-runtime',setup(build){
      // Interactive PTYs are intentionally unavailable. PowerShell runs via the approval broker.
      build.onResolve({filter:/^@opencode\/pty$/},()=>({path:'pty-disabled',namespace:'pty'}))
      build.onLoad({filter:/.*/,namespace:'pty'},()=>({contents:'export const binaryPath=undefined',loader:'js'}))
      build.onResolve({filter:/^@anthropic-ai\/claude-agent-sdk$/},()=>({path:'disabled',namespace:'omit'}))
      build.onLoad({filter:/.*/,namespace:'omit'},()=>({contents:'export const query=()=>{throw Error("Provider disabled")}',loader:'js'}))
    }}]
  })
  if(!result.success)throw new AggregateError(result.logs)
  if(production){
    const binary=readFileSync('build/agent.exe')
    if(['P743_START_','P743_SUMMARY_OK','P74.3 fixture','UNTRUSTED_FIXTURE_DIRECTIVE','p743Transport'].some(marker=>binary.includes(Buffer.from(marker))))throw Error('P74.3 terminal fixture leaked into production worker')
    if(['fixture-notices-p70','P70_NOTICE_EDIT','P70_NOTICE_PRIVATE_ANSWER'].some(marker=>binary.includes(Buffer.from(marker))))throw Error('Task-notification fixture leaked into production worker')
    if(['fixture-refs-p693','P693_REFERENCE_TASK','P693_FILE_BODY'].some(marker=>binary.includes(Buffer.from(marker))))throw Error('Quick-reference fixture leaked into production worker')
    if(['fixture-graph-p70-','P70_GRAPH_T1_REPORT','P70_GRAPH_BUDGET_MUST_NOT_RUN'].some(marker=>binary.includes(Buffer.from(marker))))throw Error('Advanced collaboration fixture leaked into production worker')
    if(['fixture-reply-p70','P70_REPLY_SEED','P70_REPLY_SELECTED'].some(marker=>binary.includes(Buffer.from(marker))))throw Error('Message-reply fixture leaked into production worker')
    if(['fixture-retract-p70','P70_RETRACT_CHANGE','P70_RETRACT_LATEST_ANSWER','P702_EDIT_REPLACEMENT','P702_EDIT_NEW_ANSWER'].some(marker=>binary.includes(Buffer.from(marker))))throw Error('Message-retraction fixture leaked into production worker')
    if(binary.includes(Buffer.from('fixture-context-p69'))||binary.includes(Buffer.from('P69_HIGH_USAGE'))||binary.includes(Buffer.from('P69_FAIL_COMPACT')))throw Error('Context acceptance fixture leaked into production worker')
    if(binary.includes(Buffer.from('fixture-schedule-p71'))||binary.includes(Buffer.from('P71_SCHEDULE_MUST_NOT_RUN')))throw Error('Schedule acceptance fixture leaked into production worker')
    if(binary.includes(Buffer.from('fixture-doc-p682-')))throw Error('Document acceptance fixture leaked into production worker')
    for(const marker of ['fixture-vision-p681-','P681_EDIT_VERIFIED','P62_BROWSER_','P62_DYNAMIC_FIXTURE','P62_DYNAMIC_OK','V6_LIVE_UPGRADE','V6_LIVE_DOWNGRADE','P60_SYNTHETIC_EDIT_FIELD','P60_COMPUTER_OK','P60_INTERACTION_','P60_PUBLIC_FIXTURE_CONTENT','P60_HAPPY_OK','P58_PEER_CONTRACT_CHECK','P58_PEER_CANCEL_CHECK','P58_PEER_MERGED','P58_ROUTE_FRONT_BACK','P58_ROUTE_MERGED','P58_ROSTER_POLICY','PUBLIC_LOOKUP_CHECK','P55_COMPLEX','P55_MERGED','P53_CHECK','P52_CHECK','P51_MANUAL_OK','P51_PROHIBITED_OK','P51_NESTED_OK','P51_ROOT_A_SENTINEL','V61_MANY','V6_DEFAULT_EDIT','V6_FULL_FILE','P4_MID_COMMIT','P4_SEARCH_OK','P3_CRASH_AFTER_TOOL','offline-fixture-key'])
      if(binary.includes(Buffer.from(marker)))throw Error('Development fixture remains in compiled worker: '+marker)
  }
}finally{if(production)unlinkSync(entry)}
