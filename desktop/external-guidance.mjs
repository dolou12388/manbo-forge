import path from 'node:path'
import {GuidanceTurn} from './guidance-runtime.mjs'
import {absoluteFileName,fileTargets} from './external-files.mjs'

// Use the usual bounded, paginated AGENTS.md reader. A drive-rooted scan is
// strictly the ancestor chain of the named target, never a scan of siblings.
const externalTurns=new WeakMap()
function onDrive(base,drive){
  let drives=externalTurns.get(base)
  if(!drives){drives=new Map();externalTurns.set(base,drives)}
  let turn=drives.get(drive.toLowerCase())
  if(!turn){
    if(drives.size>=8)throw Error('本轮外部磁盘范围过多')
    turn=new GuidanceTurn({session:{root:drive},catalog:{skills:[]},secrets:base.secrets})
    drives.set(drive.toLowerCase(),turn)
  }
  return turn
}
function withBudget(base,turn,fn){
  if(turn===base)return fn()
  turn.usedBytes=base.usedBytes;turn.pageBudget=base.pageBudget
  try{return fn()}finally{
    base.usedBytes=turn.usedBytes
    if(turn.seen)base.mark()
    for(const v of turn.instructions.values()){
      const absolute=path.join(turn.root,v.relative)
      base.instructions.set('external:'+absolute.toLowerCase(),{...v,relative:absolute,scope:path.resolve(turn.root,v.scope)})
    }
  }
}
export function externalGuide(base,name,args,access){
  if(!access)return null
  const groups=new Map([[base,['.']]])
  for(const target of fileTargets(name,args)){
    const r=absoluteFileName(target)?access.route(target):null
    const guide=!r||r.local?base:onDrive(base,r.drive)
    if(!groups.has(guide))groups.set(guide,[])
    groups.get(guide).push(r?r.path:target)
  }
  const entries=[...groups].map(([guide,paths])=>({guide,paths:[...new Set(paths)]}))
  return {
    review(mutating){
      const merged={text:'',blocked:false}
      for(const {guide,paths} of entries){
        const r=withBudget(base,guide,()=>guide.scan(paths))
        if(r.text)merged.text+=(merged.text?'\n':'')+(guide===base?'':'以下路径相对 '+guide.root+'。如需分页，请向 project_instructions 传入原目标的绝对路径与游标。\n')+r.text
        for(const prop of ['incomplete','hasPages'])if(r[prop])merged[prop]=true
        if(r.issueSummary)merged.issueSummary=[merged.issueSummary,r.issueSummary].filter(Boolean).join('；')
        if(mutating&&(r.incomplete||r.changed))merged.blocked=true
      }
      return merged
    },
    stillReviewed(){access.validate();return entries.every(({guide,paths})=>paths.every(p=>guide.stillReviewed('list_files',{path:p})))},
    tool(){
      if(name!=='project_instructions')throw Error('工具类型无效')
      const route=access.route(args.path),turn=route.local?base:onDrive(base,route.drive)
      return withBudget(base,turn,()=>{
        if(args.cursor!==undefined){
          const state=[...turn.pageStates.values()].find(s=>s.cursor===args.cursor)
          const scope=state?.scope
          if(!scope||!(scope==='.'||route.path.toLowerCase()===scope.toLowerCase()||route.path.toLowerCase().startsWith(scope.toLowerCase()+'/')))throw Error('该分页游标不属于当前目标')
          return turn.tool(name,{...args,path:scope})
        }
        const r=turn.tool(name,{...args,path:route.path});return {...r,text:'路径相对 '+turn.root+'。分页请使用原始绝对目标路径与游标。\n'+r.text}
      })
    }
  }
}
