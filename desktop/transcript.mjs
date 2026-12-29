// Renderer presentation metadata. Public notes are disjoint slices of the already
// redacted answer note. Never copy duplicate strings or accept native reasoning.
const LIMIT=64, MAX=65536
export const modes={normal:'普通',thinking:'思考',verbose:'详细'}
export function noteDelta(a,previous,next,publicSummary){
  if(!next.startsWith(previous)){delete a.summarySpans;return}
  if(!publicSummary||next.length===previous.length)return
  const at=a.tools?.length||0,start=previous.length,end=next.length
  if(end>MAX||at>10000)return
  const spans=a.summarySpans||[],last=spans.at(-1)
  if(last&&last.at===at&&last.end===start)last.end=end
  else if(spans.length<LIMIT)spans.push({at,start,end})
  if(spans.length)a.summarySpans=spans
}
export function publicNotes(m){
  const source=m.thinking
  if(typeof source!=='string'||!Array.isArray(m.summarySpans)||m.summarySpans.length>LIMIT)return []
  const out=[];let end=0,at=0
  for(const s of m.summarySpans){
    if(!s||!Number.isSafeInteger(s.at)||s.at<at||s.at>(m.tools?.length||0)||!Number.isSafeInteger(s.start)||s.start<end||!Number.isSafeInteger(s.end)||s.end<=s.start||s.end>Math.min(MAX,source.length))return []
    end=s.end;at=s.at;out.push({at,start:s.start,text:source.slice(s.start,end)})
  }
  return out
}
export function timeline(rows,notes,group=true){
  const out=[];let n=0
  for(let i=0;i<=rows.length;i++){
    while(n<notes.length&&notes[n].at===i)out.push({kind:'note',note:notes[n++]})
    if(i===rows.length)break
    const row=rows[i],name=row.t.name
    const family=group&&!row.solo&&!row.critical&&!row.running&&!row.receipt&&!row.t.changeId&&row.t.phase==='completed'&&({
      read_file:'读取',list_files:'列出目录',search_files:'搜索',web_search:'网页搜索',github_lookup:'GitHub 检索'
    })[name]
    const last=out.at(-1)
    if(family&&last?.family===family)last.rows.push(row)
    else out.push({kind:'tools',family:family||'',rows:[row]})
  }
  return out
}
export function phaseLabel(m,working,active){
  if(!working)return ''
  if(active?.t?.phase==='awaiting_approval')return '待审批'
  if(active)return '执行中'
  if(m.transportPhase==='retry')return '超时重试 '+m.retryAttempt+'/5'
  if(m.transportPhase==='summary'||m.transportPhase==='thinking')return '思考中'
  if(m.transportPhase==='answer')return '正在回复'
  if(m.transportPhase==='waiting')return '等待模型响应'
  if(m.transportPhase==='tool')return '等待下一步'
  return m.text?'正在回复':'等待模型响应'
}
export function errorTitle(m){
  const e=String(m.error||'')
  if(/模型请求超时或中断/.test(e))return '模型请求超时或中断'
  if(/模型网络请求失败/.test(e))return '模型连接失败'
  const http=/ManboAPI HTTP (\d{3})/.exec(e)
  if(http){
    const code=http[1],label=({'400':'请求无效','401':'身份验证失败','403':'访问受限','404':'资源未找到','408':'请求超时','409':'请求冲突','413':'请求过大','422':'请求校验失败','429':'请求受限','500':'服务端异常','502':'网关异常','503':'服务暂不可用','504':'网关超时'})[code]||(Number(code)>=500?'服务端异常':'模型请求失败')
    return label+' · HTTP '+code
  }
  if(/保存失败|未能安全保存/.test(e))return '保存未完成'
  if(m.runState==='interrupted'||m.runState==='stopped')return '本轮已中断'
  return '本轮未完成'
}
export function groupKey(turn,mode){return turn+':group'+(mode==='normal'?'':':'+mode)}
export function duration(ms){
  if(!Number.isSafeInteger(ms)||ms<0||ms>86400000)return ''
  return ms<1000?ms+' ms':ms<60000?(ms/1000).toFixed(ms<10000?1:0)+' 秒':Math.floor(ms/60000)+' 分 '+Math.floor(ms/1000)%60+' 秒'
}

// Old mixed provenance is never sent to Chromium. A partially covered note
// (split redaction, capped spans, old team summaries) is rebuilt from only
// positively marked ranges. Reads are bounded by the public-summary cap.
export function displayProjection(m){
  if(m?.role!=='assistant'||!m.thinking)return m
  const notes=publicNotes(m)
  if(!notes.length){const {thinking,summarySpans,...rest}=m;return {...rest,legacyNote:true}}
  if(notes[0].start===0&&notes.every((r,i)=>!i||notes[i-1].start+notes[i-1].text.length===r.start)&&notes.at(-1).start+notes.at(-1).text.length===m.thinking.length)return m
  let text='';const spans=notes.map(n=>{const start=text.length;text+=n.text;return {at:n.at,start,end:text.length}})
  return {...m,thinking:text,summarySpans:spans}
}
