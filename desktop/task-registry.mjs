import {randomUUID} from 'node:crypto'
import {win32} from 'node:path'

function overlaps(a,b){
  if(!a||!b)return true
  const normalize=p=>win32.resolve(p).toLowerCase().replace(/\\+$/,'')+'\\'
  const x=normalize(a),y=normalize(b)
  return x.startsWith(y)||y.startsWith(x)
}
export class TaskRegistry extends Map {
  limit=3
  #terminalLease=null
  get terminalBusy(){return !!this.#terminalLease}
  // Unconfined PowerShell is not restricted to its working directory. This
  // lease belongs to the operating-system job, never to a conversation turn.
  holdTerminal(j){
    if(this.#terminalLease||!this.owns(j)||j.writeScope!==''||j.stopping||j.finalizing)throw Error('当前终端无法独占写入权限，没有执行命令')
    const token=Symbol()
    this.#terminalLease=token
    return ()=>{if(this.#terminalLease===token)this.#terminalLease=null}
  }
  admit(id){
    if(this.has(id))throw Error('当前会话已在运行')
    if(this.size>=this.limit)throw Error('最多同时运行 3 个会话，请等待任务结束或在任务管理器中停止任务')
  }
  add(job){
    this.admit(job.id)
    job.runId??=randomUUID()
    job.startedAt=job.answer?.startedAt||Date.now()
    this.set(job.id,job)
    return job
  }
  owns(job){return !!job&&this.get(job.id)===job}
  finish(job){
    if(!this.owns(job))return false
    this.delete(job.id)
    return true
  }
  target(value){
    const j=this.get(value?.id)
    if(!j||j.runId!==value?.runId)throw Error('该任务已结束，请刷新')
    return j
  }
  acquire(j,info){
    if(!this.owns(j)||j.stopping||j.finalizing)return false
    if(info.kind==='research')return true
    if(this.#terminalLease)return false
// PowerShell approval is not an OS sandbox: even a command starting in a
    // project can affect any other workspace. MCP has the same broad scope.
    // Keep an acquired global lease until the whole task settles; later
    // project-file approvals must never narrow it.
    const root=(j.writeScope===''||info.kind==='file'&&info.external===true||['mcp','shell','browser','computer'].includes(info.kind))?'':j.session.root
    for(const task of this.values()){
      if(task!==j&&task.writeScope!==undefined&&overlaps(task.writeScope,root))return false
    }
    j.writeScope=root
    return true
  }
  views(){
    return Array.from(this.values(),j=>{
      const children=(j.answer?.team||[]).map(({name,task,status,model})=>({name,task,status,model}))
      const tool=j.answer?.tools?.findLast(t=>['requested','executing','awaiting_approval'].includes(t.phase))
      return {id:j.id,runId:j.runId,title:j.session.title,prompt:j.discussion?'项目讨论':j.compactionOnly?'压缩会话上下文':j.localOnly?j.prompt:j.session.messages.at(-2)?.text?.slice(0,120),projectId:j.session.projectId,model:j.answer?.model||j.kind,
        startedAt:j.startedAt,stopping:!!j.stopping,...(j.scheduleRun?{scheduleId:j.scheduleRun.id}:{}),approvalId:j.approval?.info.id,request:j.approval?.info.title,
        status:j.stopping?'正在停止':j.finalizing?'保存中':j.compactionOnly?'压缩中':j.approval?'待审批':children.some(c=>c.status==='分析中')?'并行分析':tool?.status||'运行中',children}
    })
  }
}
