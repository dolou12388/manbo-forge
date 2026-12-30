// Desktop scheduling safety helpers, independent of Electron and wall-clock IO.
import path from 'node:path'
import {permissionScope} from './permission-policy.mjs'
import {projectFor} from './project-state.mjs'

const localTools=new Set(['list_files','read_file','search_files','git_diff','write_file','edit_file','apply_patch','run_terminal','project_instructions'])
const publicTools=new Set(['web_search','github_lookup'])

export function scheduledToolAllowed(name,workspace){
  return publicTools.has(name)||workspace===true&&localTools.has(name)
}

// Pin a real, specific workspace without changing the selected session or
// minting a full-access grant. Reject the app profile and its ancestors.
const overlaps=(a,b)=>{
  const norm=x=>path.resolve(x).toLowerCase().replace(/[\\/]+$/,'')+path.sep
  const x=norm(a),y=norm(b);return x.startsWith(y)||y.startsWith(x)
}
export function scheduleScopeValid(db,s,protectedStore){
  if(!db?.key||!s||s.agentId||s.worker||s.archived||!Array.isArray(db.models)||!db.models.includes(s.model)||s.recovery?.length||s.retractJournal||
    db.sessions?.filter(row=>row.id===s.id).length!==1||!db.sessions.includes(s))return false
  if(!s.root)return !s.projectId
  try{
    const p=projectFor(db,s)
    return !!p&&!p.archived&&!overlaps(s.root,protectedStore)&&!!permissionScope({...db,active:s.id},s)
  }catch{return false}
}

export class ScheduleClock{
  #wall=null;#mono=null
  observe(wall,mono,resumed=false){
    if(!Number.isFinite(wall)||!Number.isFinite(mono))return 'clock-gap'
    const w=this.#wall===null?0:wall-this.#wall,m=this.#mono===null?0:mono-this.#mono
    this.#wall=wall;this.#mono=mono
    // A known resume (or lengthy event loop stall) skips due occurrences,
    // not future ones. A backward clock or discontinuity without an OS
    // resume signal is ambiguous: pause all enabled plans.
    if(w<0||m<0)return 'clock-gap'
    if(resumed)return 'missed'
    if(Math.abs(w-m)>5000)return 'clock-gap'
    return w>60000||m>60000?'missed':null
  }
}
const notices=Object.freeze({
  approval:'定时任务等待审批',
  succeeded:'定时任务已完成',
  failed:'定时任务未完成，已暂停',
  interrupted:'定时任务已中断，不会自动重试',
  stopped:'定时任务已停止',
  paused:'定时任务已暂停，请核对下次运行'
})
export function scheduleNoticeText(kind){
  return Object.hasOwn(notices,kind)?{title:'Manbo Forge',body:notices[kind]+'。打开任务管理器查看。'}:null
}
