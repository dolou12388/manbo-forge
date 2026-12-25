import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {spawn,spawnSync} from 'node:child_process'
import {ensure} from './mcp-config.mjs'

export function localTransport(config,onClose){
  const exe=fs.realpathSync.native(config.command)
  ensure(exe.toLowerCase()===config.command.toLowerCase()&&fs.statSync(exe).isFile(),'服务路径无效或被重定向')
  const {SystemRoot,TEMP,TMP}=process.env
  const cwd=fs.mkdtempSync(path.join(os.tmpdir(),'manbo-mcp-'))
  const proc=spawn(exe,config.args,{cwd,env:{SystemRoot,WINDIR:SystemRoot,TEMP,TMP},shell:false,windowsHide:true,stdio:['pipe','pipe','ignore']})
  let buffer='',waiting,closed=false
  function close(){
    if(closed)return
    closed=true
    waiting?.reject(Error('MCP 连接中断'))
    waiting=null
    proc.stdin.destroy()
    if(proc.pid&&proc.exitCode===null){
      spawnSync(path.join(SystemRoot,'System32','taskkill.exe'),['/PID',String(proc.pid),'/T','/F'],{windowsHide:true,timeout:2500,stdio:'ignore'})
      if(proc.exitCode===null)proc.kill()
    }
    onClose()
  }
  proc.on('error',close).on('close',()=>{close();try{fs.rmdirSync(cwd)}catch{}})
  proc.stdin.on('error',close)
  proc.stdout.on('error',close).setEncoding('utf8').on('data',chunk=>{
    try{
      buffer+=chunk
      ensure(Buffer.byteLength(buffer)<=524288)
      let i
      while((i=buffer.indexOf('\n'))>=0){
        const line=buffer.slice(0,i).trim()
        buffer=buffer.slice(i+1)
        if(!line)continue
        const msg=JSON.parse(line)
        ensure(msg?.jsonrpc==='2.0')
        if(msg.method==='ping'&&Number.isSafeInteger(msg.id)){
          proc.stdin.write(JSON.stringify({jsonrpc:'2.0',id:msg.id,result:{}})+'\n')
          continue
        }
        if(msg.method==='notifications/tools/list_changed')return close()
        if(msg.id===undefined&&msg.method?.startsWith('notifications/'))continue
        ensure(waiting&&msg.id===waiting.id&&!msg.method)
        waiting.resolve(msg);waiting=null
      }
    }catch{close()}
  })
  return {close,send(msg){
    ensure(!closed&&!waiting,'连接不可用')
    return new Promise((resolve,reject)=>{
      if(msg.id!==undefined)waiting={id:msg.id,resolve,reject}
      proc.stdin.write(JSON.stringify(msg)+'\n')
      if(msg.id===undefined)resolve()
    })
  }}
}
