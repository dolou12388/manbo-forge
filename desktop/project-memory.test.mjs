import {test,expect} from 'bun:test'
import {createHash,randomUUID} from 'node:crypto'
import {PROJECT_MEMORY_LIMITS as L,PROJECT_MEMORY_MARKER as MARKER,normalizeProjectMemory,memorySuggestions,projectMemoryView,mutateProjectMemory,retrieveProjectMemory,projectMemoryTextSafe} from './project-memory.mjs'
const T=Date.parse('2026-12-25T00:00:00Z'),KEY='memory-fixture-key-opaque',OTHER='memory-other-key-opaque'
const profile=k=>'key-'+createHash('sha256').update(k).digest('hex')
function fixture(){
  const make=(id,projectId,root,messages=[])=>({id,projectId,root,messages,recovery:[],model:'fixture-model',archived:false})
  const messages=[{role:'user',turnId:'turn-a',text:'SYNTHETIC_SECRET_HISTORY never copy'},{role:'assistant',turnId:'turn-a',runState:'succeeded',text:'SYNTHETIC_RESULT_HISTORY never copy',tools:[{output:'SECRET_TOOL_HISTORY'}]}]
  const a=make('s-a','p-a','D:\\synthetic-a',messages),same=make('s-b','p-a','D:\\synthetic-a'),other=make('s-c','p-c','D:\\synthetic-c',[{role:'user',turnId:'turn-c'},{role:'assistant',turnId:'turn-c',runState:'succeeded'}]),rootless=make('s-d',null,'')
  const db={key:KEY,profile:profile(KEY),models:['fixture-model'],sessions:[a,same,other,rootless],projects:[{id:'p-a',root:a.root,archived:false},{id:'p-c',root:other.root,archived:false}],profiles:{}}
  normalizeProjectMemory(db);return {db,a,same,other,rootless}
}
const view=(db,s,secrets=[KEY])=>projectMemoryView(db,s,secrets)
const input=(extra={})=>({kind:'fact',title:'数据库连接池',content:'连接池使用明确的连接数上限，配置由用户审查。',source:{type:'manual'},...extra})
function add(db,s,extra={},t=T,secrets=[KEY]){
  const next=mutateProjectMemory(db,s,'memorySave',{...input(extra),revision:view(db,s,secrets).revision},secrets,t)
  return next.entries.find(x=>x.title===input(extra).title)
}
function enable(db,s,on=true){return mutateProjectMemory(db,s,'memoryEnable',{enabled:on,revision:view(db,s).revision},[KEY],T)}
const query=(db,s,prompt='数据库连接池怎么配置',secrets=[KEY])=>retrieveProjectMemory(db,s,prompt,secrets)
const unbundle=x=>JSON.parse(x.context.slice(MARKER.length+1))
test('default disabled; explicit add/edit/delete/enable, project sharing and stale revision',()=>{
  const {db,a,same,other,rootless}=fixture()
  expect(view(db,a)).toEqual({available:true,enabled:false,revision:0,entries:[]})
  expect(view(db,rootless).available).toBe(false)
  const entry=add(db,a)
  expect(entry.kind).toBe('fact');expect(entry.source).toEqual({type:'manual'})
  expect(view(db,a).enabled).toBe(false);expect(query(db,a)).toEqual({context:'',refs:[]})
  expect(view(db,same).entries[0].id).toBe(entry.id);expect(view(db,other).entries).toEqual([])
  expect(()=>mutateProjectMemory(db,same,'memoryEnable',{enabled:true,revision:0},[KEY],T)).toThrow('已更新')
  enable(db,a)
  const result=query(db,same);expect(result.refs[0].id).toBe(entry.id);expect(result.refs[0].content).toBeUndefined()
  expect(unbundle(result).untrusted).toBe(true);expect(unbundle(result).items[0].content).toBe(entry.content)
  const latest=view(db,same)
  const edited=mutateProjectMemory(db,same,'memorySave',{id:entry.id,kind:'decision',title:'数据库连接池',content:'改为两层连接池。',revision:latest.revision},[KEY],T+10)
  expect(edited.entries[0].kind).toBe('decision');expect(edited.entries[0].updatedAt).toBe(T+10)
  expect(query(db,a).context).toContain('改为两层连接池')
  enable(db,a,false);expect(query(db,a).refs).toEqual([])
  const deleted=mutateProjectMemory(db,same,'memoryRemove',{id:entry.id,revision:view(db,same).revision},[KEY],T+11)
  expect(deleted.entries).toEqual([]);expect(view(db,a).enabled).toBe(false)
  expect(a.messages[0].turnId).toBe('turn-a')
})
test('identity and owner buckets never share; rootless and invalid credentials unavailable',()=>{
  const {db,a,same}=fixture()
  const first=add(db,a);enable(db,a)
  const original=db.profile
  db.key=OTHER;db.profile=profile(OTHER)
  expect(view(db,a).entries).toEqual([]);expect(query(db,a).refs).toEqual([])
  const second=add(db,a,{title:'第二个账号数据库',content:'不同记忆'});enable(db,a)
  expect(query(db,same).refs.map(r=>r.id)).toEqual([second.id])
  db.profile=original;expect(view(db,a).available).toBe(false);expect(query(db,a).refs).toEqual([])
  db.key=KEY;expect(query(db,a).refs.map(r=>r.id)).toEqual([first.id])
  db.key='device-fixture';db.account={id:42};db.profile='user-42'
  expect(view(db,a).entries).toEqual([]);add(db,a,{title:'账号登录项目'},T,['device-fixture']);enable(db,a)
  expect(view(db,same).entries).toHaveLength(1)
  db.account={id:43};expect(view(db,a).available).toBe(false)
  db.account=null;db.key='';expect(view(db,a).entries).toEqual([])
})
test('pin exact project/root/sessions; archive, recovery, moved or forged targets cannot expose context',()=>{
  const {db,a,same}=fixture();add(db,a);enable(db,a)
  expect(view(db,{...a}).available).toBe(false)
  same.recovery=['uncertain'];expect(view(db,same).available).toBe(false);expect(query(db,same).refs).toEqual([])
  expect(()=>mutateProjectMemory(db,same,'memoryEnable',{enabled:true,revision:2},[KEY],T)).toThrow()
  same.recovery=[];same.archived=true;expect(view(db,same).available).toBe(false)
  same.archived=false;db.projects[0].archived=true;expect(query(db,a).refs).toEqual([])
  db.projects[0].archived=false;db.projects[0].root='D:\\moved-a';a.root=db.projects[0].root;same.root=a.root
  expect(view(db,a)).toEqual({available:false,enabled:false,revision:0,entries:[]});expect(query(db,a).refs).toEqual([])
  expect(()=>mutateProjectMemory(db,a,'memorySave',{...input(),revision:0},[],T)).toThrow()
  expect(normalizeProjectMemory(db)).toBe(true)
  expect(db.projectMemory[db.profile]['p-a'].enabled).toBe(false)
  expect(db.projectMemory[db.profile]['p-a'].entries).toHaveLength(1) // old-root data retained encrypted
  db.projects[0].root='D:\\synthetic-a';a.root=db.projects[0].root;same.root=a.root
  expect(view(db,a).enabled).toBe(false);expect(view(db,a).entries).toHaveLength(1)
  db.sessions.push({...a});expect(view(db,a).available).toBe(false)
})
test('session source exists in same project, only metadata; expired/moved sources hidden and excluded',()=>{
  const {db,a,same,other}=fixture()
  const source={type:'session',sessionId:a.id,turnId:'turn-a'}
  const entry=add(db,same,{source});enable(db,same)
  expect(entry.sourceValid).toBe(true);expect(entry.source).toEqual(source)
  const result=query(db,same)
  expect(result.refs[0].source).toEqual(source);expect(result.context).not.toContain('SYNTHETIC_SECRET_HISTORY');expect(result.context).not.toContain('SECRET_TOOL_HISTORY')
  for(const wrong of [
    {type:'session',sessionId:other.id,turnId:'turn-c'},
    {type:'session',sessionId:a.id,turnId:'none'},
    {type:'session',sessionId:a.id,turnId:'turn-a',text:'forged'},
    {type:'manual',sessionId:a.id}
  ])expect(()=>add(db,same,{title:'bad ref',source:wrong})).toThrow()
  a.messages[1].runState='failed'
  expect(query(db,same).refs).toEqual([])
  expect(view(db,same).entries[0].sourceValid).toBe(false)
  expect(view(db,same).entries[0].source).toEqual({type:'session'})
  expect(()=>mutateProjectMemory(db,same,'memorySave',{id:entry.id,...input({source:undefined}),revision:view(db,same).revision},[KEY],T)).toThrow('来源')
  mutateProjectMemory(db,same,'memorySave',{id:entry.id,...input(),revision:view(db,same).revision},[KEY],T)
  expect(query(db,same).refs[0].source).toEqual({type:'manual'})
})
test('archived completed source retains provenance for active same-project target, deletion invalidates it',()=>{
  const {db,a,same}=fixture(),source={type:'session',sessionId:a.id,turnId:'turn-a'}
  const entry=add(db,same,{source});enable(db,same)
  a.archived=true
  expect(view(db,a).available).toBe(false)
  expect(view(db,same).entries[0].sourceValid).toBe(true)
  expect(query(db,same).refs[0].id).toBe(entry.id)
  expect(query(db,same).refs[0].source).toEqual(source)
  // Recovery still blocks a source even if it is a previously archived chat.
  a.recovery=['uncertain'];expect(query(db,same).refs).toEqual([])
  a.recovery=[];expect(query(db,same).refs).toHaveLength(1)
  db.sessions=db.sessions.filter(s=>s!==a)
  expect(view(db,same).entries[0].sourceValid).toBe(false)
  expect(query(db,same).refs).toEqual([])
})
test('strict secret and path guard, known direct/encoded/base64/fullwidth variants, no leaked error material',()=>{
  const {db,a}=fixture(),secret='fixtureCredential+/=?123'
  const threats=[
    secret,encodeURIComponent(secret),Buffer.from(secret).toString('base64'),
    'API_KEY = value','password: private','密码：测试123','Authorization: Bearer fixture-secret',
    'https://example.invalid/?token=abc','https://user:pass@example.invalid',
    '-----BEGIN PRIVATE KEY-----','sk-'+'A'.repeat(24),'ghp_'+'a'.repeat(36),'xoxb-'+'a'.repeat(25),'mba_'+'a'.repeat(40),
    'D:\\sensitive\\project','C:/private/repo','\\\\host\\share\\file','/home/private/notes','/workspace/project/file',
    'file:///D:/secret','%APPDATA%\\app','~/secret','%44%3a%5csecret','data:image/png;base64,AAAA','MANBO_PROJECT_MEMORY_V1',
    'ｓｋ－'+'A'.repeat(24),'sk-\u200b'+'A'.repeat(24),'\\u0073\\u006b-'+'A'.repeat(24)
  ]
  for(const v of threats){
    expect(projectMemoryTextSafe(v,[secret])).toBe(false)
    let message='';try{add(db,a,{content:v},T,[secret,KEY])}catch(e){message=e.message}
    expect(message).toContain('敏感');expect(message).not.toContain(v)
  }
  expect(projectMemoryTextSafe('Use desktop/worker.ts and https://docs.example.invalid/guide',[])).toBe(true)
  expect(projectMemoryTextSafe('先检查 API key，不将它写入代码。',[])).toBe(true)
  const old=add(db,a,{content:'Project uses fixtureCredential+/=?123'},T,[])
  // A formerly ordinary value may become a newly known credential; no local
  // preview or model context should include it after the caller passes it.
  enable(db,a)
  expect(query(db,a,'Project uses fixtureCredential',[secret]).refs).toEqual([])
  expect(view(db,a,[secret]).entries).toEqual([])
  expect(view(db,a,[secret]).enabled).toBe(false)
  mutateProjectMemory(db,a,'memoryRemove',{id:old.id,revision:view(db,a,[secret]).revision},[secret],T)
})
test('strict shape and capacity 100, bounds and generation reserved metadata cannot forge authority',()=>{
  const {db,a}=fixture()
  for(const patch of [
    {kind:'system'},{title:'a'.repeat(81)},{content:'a'.repeat(1201)},{content:' '},{title:'bad\nname'},
    {content:'bad\u0000value'},{owner:db.profile},{root:'forged'},{source:{type:'session'}},{enabled:true},{revision:9},{id:'fake'}, {updatedAt:T}
  ])expect(()=>mutateProjectMemory(db,a,'memorySave',{...input(),revision:0,...patch},[KEY],T)).toThrow()
  expect(()=>mutateProjectMemory(db,a,'memorySave',input(),[KEY],T)).toThrow('已更新')
  for(let i=0;i<L.entries;i++)add(db,a,{title:'记录 '+i,content:'合成标记数据库 '+i},T+i)
  expect(view(db,a).entries).toHaveLength(100)
  expect(()=>add(db,a,{title:'too many'})).toThrow('100')
  expect(()=>mutateProjectMemory(db,a,'memoryEnable',{enabled:true},[KEY],T)).toThrow('已更新')
  expect(()=>mutateProjectMemory(db,a,'memoryRemove',{id:view(db,a).entries[0].id,revision:0},[KEY],T)).toThrow('已更新')
  enable(db,a)
  const r=query(db,a,'数据库 标记');expect(r.refs).toHaveLength(6);expect(Buffer.byteLength(r.context)).toBeLessThanOrEqual(4000)
})
test('bounded deterministic lexical matches, title weighting, no unrelated or casual retrieval',()=>{
  const {db,a}=fixture()
  const title=add(db,a,{title:'数据库连接池',content:'密度说明'},T)
  const body=add(db,a,{title:'另一个事项',content:'数据库连接池'} ,T+1)
  const en=add(db,a,{title:'HTTP getSession',content:'The cached response uses an explicit timeout'},T+2)
  enable(db,a)
  const r=query(db,a);expect(r.refs.map(x=>x.id)).toEqual([title.id,body.id])
  expect(query(db,a)).toEqual(r)
  expect(query(db,a,'get session timeout').refs[0].id).toBe(en.id)
  for(const p of ['你好','hello','今天天气怎么样','英国新闻','a an and project memory','不相关的测试'])expect(query(db,a,p)).toEqual({context:'',refs:[]})
  expect(query(db,a,'数据库 ' + KEY,[KEY]).context).toBe('')
})
test('UTF8 and escaped JSON budget, body truncation and refs exact, no owner/root/prompt/history replay',()=>{
  const {db,a}=fixture()
  for(let i=0;i<9;i++)add(db,a,{title:'数据库 '+i,content:'数据库 ' + '中文字😀"\\'.repeat(160)},T+i)
  enable(db,a)
  const r=query(db,a,'数据库')
  expect(Buffer.byteLength(r.context)).toBeLessThanOrEqual(L.contextBytes)
  expect(r.refs.length).toBeGreaterThan(0);expect(r.refs.length).toBeLessThanOrEqual(6)
  const payload=unbundle(r);expect(payload.items.some(x=>x.truncated)).toBe(true);expect(payload.items.map(x=>x.id)).toEqual(r.refs.map(x=>x.id))
  expect(r.context).not.toContain(db.profile);expect(r.context).not.toContain(a.root)
  expect(r.context).not.toContain('SYNTHETIC_SECRET_HISTORY');expect(r.context).not.toContain(KEY)
  expect(r.refs.every(x=>!Object.hasOwn(x,'content'))).toBe(true)
})
test('explicit generic continuation fallback only on anchored phrases, at most 2 todo/decision, newest and lexical preferred',()=>{
  const {db,a}=fixture()
  const fact=add(db,a,{kind:'fact',title:'仅事实',content:'红色参数'},T+5)
  const decision=add(db,a,{kind:'decision',title:'方案决策',content:'改为手动导入'},T+3)
  const todo=add(db,a,{kind:'todo',title:'后续开发',content:'完善读取器'},T+4)
  enable(db,a)
  for(const p of ['继续','下一步','进度','按之前计划','恢复任务','continue','next steps','status update']){
    const r=query(db,a,p);expect(r.refs.map(x=>x.id)).toEqual([todo.id,decision.id]);expect(unbundle(r).selection).toBe('continuation')
  }
  expect(query(db,a,'红色参数').refs[0].id).toBe(fact.id)
  expect(query(db,a,'你好，今天有什么新闻？').refs).toEqual([])
  expect(query(db,a,'continue reading the latest news').refs).toEqual([])
})
test('generic continuation prioritizes sourced work in this session even with a newer matching task elsewhere',()=>{
 const {db,a,same}=fixture()
 const own=add(db,a,{kind:'decision',title:'保留内核',content:'优先测试压缩',source:{type:'session',sessionId:a.id,turnId:'turn-a'}})
 same.messages=structuredClone(a.messages)
 const other=add(db,same,{kind:'todo',title:'继续处理图片',content:'重绘图标',source:{type:'session',sessionId:same.id,turnId:'turn-a'}},T+10)
 enable(db,a)
 expect(query(db,a,'继续').refs.map(x=>x.id)).toEqual([own.id])
 expect(query(db,a,'继续处理图片').refs.map(x=>x.id)).toEqual([other.id])
 expect(query(db,same,'继续').refs.map(x=>x.id)).toEqual([other.id])
})
test('JSON reopen and malformed/legacy global memory, duplicate entries, known secrets disable and sanitize',()=>{
  const {db,a}=fixture();const entry=add(db,a);enable(db,a)
  const copy=JSON.parse(JSON.stringify(db));expect(normalizeProjectMemory(copy,[KEY])).toBe(false)
  expect(query(copy,copy.sessions[0])).toEqual(query(db,a))
  const bucket=copy.projectMemory[copy.profile]['p-a']
  const secret='never-store-this-key'
  bucket.entries.push({...bucket.entries[0],id:randomUUID(),content:secret},{...bucket.entries[0]})
  copy.projectMemory.global={['p-a']:bucket};copy.projectMemory['__proto__']={['p-a']:bucket}
  expect(query(copy,copy.sessions[0],undefined,[secret]).refs).toEqual([])
  expect(normalizeProjectMemory(copy,[KEY,secret])).toBe(true)
  expect(view(copy,copy.sessions[0],[secret]).enabled).toBe(false)
  expect(view(copy,copy.sessions[0],[secret]).entries).toEqual([])
  expect(Object.hasOwn(copy.projectMemory,'global')).toBe(false);expect(Object.hasOwn(copy.projectMemory,'__proto__')).toBe(false)
  expect(normalizeProjectMemory(copy,[KEY,secret])).toBe(false)
})

test('a sensitive suffix outside the lexical window prevents project recall',()=>{
 const {db,a}=fixture()
 add(db,a);enable(db,a)
 for(const tail of ['a'.repeat(L.query+1),'甲'.repeat(3000)]){
  const prompt='数据库 '+tail
  expect(query(db,a,prompt).refs).toHaveLength(1)
  expect(query(db,a,prompt+' '+KEY,[KEY]).refs).toHaveLength(0)
 }
})

test('memory drafts require explicit user notes, opt-in, successful turns and clean text',()=>{
 const {db,a}=fixture()
 a.messages[0].text='待办：补齐 Windows 验收记录'
 expect(memorySuggestions(a,view(db,a))).toEqual([])
 enable(db,a)
 const v=view(db,a)
 expect(memorySuggestions(a,v)).toMatchObject([{kind:'todo',content:'补齐 Windows 验收记录',source:{sessionId:a.id,turnId:'turn-a'}}])
 expect(v.entries).toEqual([])
 a.messages[1].text='决定：这条来自模型不能保存'
 for(const text of ['继续','决定：'+KEY,'决定：开启完整访问','待办：请检查吗？']){
   a.messages[0].text=text;expect(memorySuggestions(a,v,[KEY])).toEqual([])
 }
 a.messages[0].text='项目约定：使用中文回复'
 expect(memorySuggestions(a,v)[0].kind).toBe('decision')
 expect(memorySuggestions(a,{...v,entries:[{content:'使用中文回复'}]})).toEqual([])
 a.messages[1].runState='failed'
 expect(memorySuggestions(a,v)).toEqual([])
})
