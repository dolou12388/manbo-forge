// Preview release coordinator. No private keys, SSH targets or CNB credentials here.
import fs from 'node:fs'
import path from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {parseArgs,isDeepStrictEqual} from 'node:util'
import {createHash,randomUUID} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {createInterface} from 'node:readline/promises'
import {artifactFor,parseVerifiedLatest,compareVersions} from '../desktop/release-manifest.mjs'
import {validReleasePolicy} from '../desktop/release-policy.mjs'

const root=path.resolve(import.meta.dirname,'..')
const policyFile=path.join(root,'release-keys/preview-policy.json')
const json=p=>JSON.parse(fs.readFileSync(p,'utf8'))
const pkg=json(path.join(root,'package.json')),policy=json(policyFile)
const exe=version=>artifactFor(policy.artifactPrefix,version)
const write=(file,value)=>fs.writeFileSync(file,JSON.stringify(value,null,2)+'\n',{flag:'wx'})
export function requireOK(ok,message){if(!ok)throw Error(message)}
export function options(args){
  for(const key of ['--version','--resume','--publish','--plan'])requireOK(args.filter(a=>a===key||a.startsWith(key+'=')).length<2,'禁止重复选项 '+key)
  const v=parseArgs({args,options:{version:{type:'string'},resume:{type:'string'},publish:{type:'boolean'},plan:{type:'boolean'},help:{type:'boolean'}}}).values
  if(v.help)return v
  requireOK(/^(?:0|[1-9]\d{0,5})(?:\.(?:0|[1-9]\d{0,5})){2}$/.test(v.version||''),'请提供三段式 --version')
  requireOK(compareVersions(v.version,pkg.version)>=0&&compareVersions(v.version,'0.18.4')>0,'版本不得低于源码版本，且须高于预览基线')
  requireOK(!(v.plan&&(v.publish||v.resume)),'--plan 不与发布或恢复混用')
  return v
}
export function digest(file){
  const st=fs.lstatSync(file)
  requireOK(st.isFile()&&st.nlink===1&&st.size>0&&st.size<1200*1024*1024&&fs.realpathSync.native(file).toLowerCase()===path.resolve(file).toLowerCase(),'文件异常或存在重定向')
  const bytes=fs.readFileSync(file)
  return {name:path.basename(file),bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex').toUpperCase(),sha512:createHash('sha512').update(bytes).digest('hex').toUpperCase()}
}
export function verifyStage(stage,version,signed=false){
  const release=path.join(stage,'release'),name=exe(version)
  const meta=json(path.join(stage,'installer-manifest.json'))
  requireOK(validReleasePolicy(policy)&&policy.mode==='ed25519'&&isDeepStrictEqual(json(path.join(stage,'compiled-policy.json')),policy),'编译更新策略不一致')
  requireOK(meta.version===version&&meta.updatesEnabled&&meta.policy===policy.mode&&meta.appId===policy.appId&&meta.productName===policy.productName&&meta.exeName===policy.exeName,'安装包身份不符')
  const files=[name,name+'.blockmap','latest.unsigned.yml'].map(n=>digest(path.join(release,n)))
  for(const f of files){
    const a=meta.artifacts[f.name]
    requireOK(a?.bytes===f.bytes&&a.sha512===Buffer.from(f.sha512,'hex').toString('base64'),'候选产物摘要不一致')
  }
  if(signed){
    const latest=path.join(release,'latest.yml')
    files[2]=digest(latest)
    const m=parseVerifiedLatest(fs.readFileSync(latest),policy)
    const maps=Object.values(m.blockMaps)
    requireOK(m.version===version&&m.targetPolicy.mode==='ed25519'&&maps.length===1&&[m.file,...maps].every((a,i)=>a.name===files[i].name&&a.size===files[i].bytes&&a.sha512===meta.artifacts[a.name].sha512),'签名清单与候选不一致')
  }
  return files
}
export async function publishFlow(ops,confirm,log){
  const step=async name=>{
    log(name,'start')
    try{await ops[name]()}
    catch(err){log(name,'failed');throw err}
    log(name,'ok')
  }
  await step('preflight')
  await confirm('SEAL')
  await step('seal')
  await step('audit')
  await confirm('DRAFT')
  await step('proof')
  await step('draft')
  await step('upload')
  await step('checkDraft')
  await confirm('PUBLISH')
  await step('publish')
  await step('verifyPublic')
  await step('render')
  await confirm('SWITCH')
  log('switchEdge','start')
  try{await ops.switchEdge()}
  catch(err){log('switchEdge','failed');throw err}
  try{
    log('switchEdge','ok')
    await step('verifyEdge')
  }catch(err){
    // A failed journal write must never prevent the compensating action.
    await ops.rollback()
    log('rollback','ok')
    throw err
  }
  await step('report')
}
const env={...process.env}
for(const k of Object.keys(env))if(/^(MANBO_|FORGE_|CSC_|WIN_CSC_|GH_|GITHUB_|CNB_|NODE_OPTIONS|BUN_OPTIONS|ELECTRON_RUN_AS_NODE)|TOKEN|PASSWORD|SECRET|API_KEY/i.test(k))delete env[k]
function run(bin,args,extra={},capture=false){
  try{return execFileSync(bin,args,{cwd:root,env:{...env,...extra},windowsHide:true,encoding:'utf8',stdio:capture?['ignore','pipe','pipe']:'inherit'})?.trim()}
  catch{throw Error('命令失败 '+path.basename(bin)+' '+args[0])}
}
async function main(){
  const opt=options(process.argv.slice(2))
  if(opt.help){console.log('bun run release --version X.Y.Z [--plan | --resume <stage>] [--publish]');return}
  const version=opt.version
  console.log('Manbo Forge preview',version,exe(version),policy.feed)
  if(opt.plan){console.log('仅预览 · 类型检查 → 全量测试 → NSIS → 审核签封 → GitHub 校验记录与 CNB 草稿 → 发布验收 → 切换预览入口');return}
  const base=path.resolve(process.env.FORGE_RELEASE_ROOT||'D:/Manbo-Releases')
  const stage=opt.resume?path.resolve(opt.resume):path.join(base,'manbo-installer-preview-'+version+'-'+randomUUID())
  requireOK(process.platform==='win32'&&process.arch==='x64'&&path.dirname(stage)===base&&path.basename(stage).startsWith('manbo-installer-preview-'+version+'-'),'需 Windows x64 与指定版本独立目录')
  requireOK(process.version==='v'+pkg.engines.node&&run('bun.exe',['--version'],{},true)===pkg.engines.bun,'请使用 package.json 锁定的 Node 和 Bun')
  const git=(...args)=>run('git.exe',args,{},true)
  const identity=()=>({version,commit:git('rev-parse','HEAD'),clean:!git('status','--porcelain','--untracked-files=all')})
  const source=identity()
  if(!source.clean)console.log('工作区有未提交改动，本次候选只用于本地测试，不可发布。')
  if(opt.resume)requireOK(fs.realpathSync.native(stage).toLowerCase()===stage.toLowerCase(),'恢复目录不可重定向')
  if(opt.publish)requireOK(source.clean&&process.stdin.isTTY&&!process.env.CI&&!process.env.GITHUB_ACTIONS,'真实发布只允许本机交互终端和干净的已提交源码')
  fs.mkdirSync(base,{recursive:true})
  requireOK(fs.realpathSync.native(base).toLowerCase()===base.toLowerCase(),'发布目录不可重定向')
  const lock=path.join(base,'.forge-preview.lock')
  fs.writeFileSync(lock,String(process.pid),{flag:'wx'})
  try{
    const receipt=path.join(stage,'candidate.json')
    console.log('候选目录',stage)
    if(!opt.resume){
      run('bun.exe',['run','check'])
      run('bun.exe',['run','test'])
      run('bun.exe',['desktop/installer-build.mjs','--policy',policyFile,'--version',version],{MANBO_OUTPUT:stage})
      requireOK(isDeepStrictEqual(identity(),source),'构建期间源码发生变化')
      write(receipt,{...source,files:verifyStage(stage,version)})
    }
    const snapshot=json(receipt)
    const check=()=>requireOK(isDeepStrictEqual(snapshot,{...identity(),files:verifyStage(stage,version)}),'候选、工作区或版本发生变化，请重新构建')
    check()
    console.log('候选校验通过，安装器 SHA256',snapshot.files[0].sha256)
    if(!opt.publish){console.log('本次仅本地校验，未执行签名、上传或切换。');return}
    const provider=process.env.FORGE_RELEASE_PROVIDER
    requireOK(provider&&path.isAbsolute(provider)&&fs.realpathSync.native(provider).toLowerCase()===path.resolve(provider).toLowerCase()&&path.relative(root,provider).split(path.sep)[0]==='..','请配置仓库外的受信发布驱动 FORGE_RELEASE_PROVIDER')
    const {createProvider}=await import(pathToFileURL(provider).href)
    const ops=await createProvider({root,stage,source,policy,verify:()=>{check();return verifyStage(stage,version,true)}})
    const actions={SEAL:'离线签名',DRAFT:'推送 GitHub 独立校验记录、创建 CNB 草稿并上传附件',PUBLISH:'公开 CNB 预发布版',SWITCH:'切换 dl.manbo.cloud 的 preview 入口并在验收失败时恢复'}
    const confirm=async action=>{
      const rl=createInterface({input:process.stdin,output:process.stdout})
      const text=action+' '+version
      try{requireOK(await rl.question(actions[action]+'，请输入 '+text+' 确认：')===text,'已暂停，保留候选与进度')}
      finally{rl.close()}
      check()
    }
    await publishFlow(ops,confirm,(step,status)=>{
      console.log(step,status)
      fs.appendFileSync(path.join(stage,'events.jsonl'),JSON.stringify({time:new Date().toISOString(),step,status})+'\n')
    })
  }catch(err){
    if(fs.existsSync(path.join(stage,'publication')))console.error('请核对候选目录中的 events.jsonl 和 publication 记录后再恢复。')
    throw err
  }finally{fs.unlinkSync(lock)}
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  main().catch(e=>{console.error('发布停止。',/^[\u4e00-\u9fff]/.test(e.message)?e.message:'外部工具或参数校验失败，请检查命令和发布记录');process.exitCode=1})
}
