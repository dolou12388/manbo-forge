// Only the visible *text* channel is inspected. Native private reasoning, encrypted
// fields, model metadata and tool results are never consulted by this projection.
const LIMIT=2*1024*1024,RECORD=64*1024
const signs=['<think>','</think>','\\<think>','\\</think>']
const tagLimit=Math.max(...signs.map(s=>s.length))
export function answerStream(){return lexer()}
function lexer(ignore=new Set(),initial){
  let held='',depth=0,tagFence='',fenceWidth=0,closeFence=false,inline=null
  let lineBlank=initial?.lineBlank??true,indent=initial?.indent??0,previousBlank=initial?.previousBlank??true,previousIndented=initial?.previousIndented??false,indented=initial?.indented??false,slashes=0
  const geometry=()=>({lineBlank,indent,previousBlank,previousIndented,indented})
  const state=()=>({depth,tagFence,fenceWidth,closeFence})
  function progress(c){
    if(c==='\n'){previousBlank=lineBlank;previousIndented=indented;lineBlank=true;indent=0;indented=false;slashes=0;return}
    if(lineBlank&&(c===' '||c==='\t'))indent=c===' '?indent+1:indent+4-indent%4
    else if(c!=='\r')lineBlank=false
    slashes=c==='\\'?slashes+1:0
  }
  function take(chunk='',end=false){
    const source=held+String(chunk);held=''
    let out='',notes='',i=0
    const put=s=>{if(depth)notes+=s;else out+=s}
    const unmatched=()=>{
      const item=inline;if(!item)return
      inline=null
      // CommonMark only creates a code span if its delimiter actually closes.
      // Until then keep the candidate private, including any possible notes.
      // An unmatched run cannot match later in this terminated paragraph.
      const skipped=new Set(ignore);skipped.add(item.width)
      const p=lexer(skipped,item.origin),v=p.take(item.body,true),st=p.state()
      out+=v.text;notes+=v.thinking;depth=st.depth;tagFence=st.tagFence;fenceWidth=st.fenceWidth;closeFence=st.closeFence
    }
    while(i<source.length){
      const c=source[i]
      if(inline&&c==='\n'&&lineBlank)unmatched()
      if(inline){
        if(c==='`'){
          let j=i+1;while(j<source.length&&source[j]===c)j++
          if(j===source.length&&!end){held=source.slice(i);break}
          const run=source.slice(i,j)
          if(run.length===inline.width){out+=inline.body+run;inline=null}else inline.body+=run
          progress(c);i=j;continue
        }
        inline.body+=c;progress(c);i++
        // Beyond the application's entire display limit, do not allow an
        // infinite malformed span to retain unbounded live data.
        if(inline.body.length>LIMIT)unmatched()
        continue
      }
      if(lineBlank&&c!==' '&&c!=='\t'&&c!=='\r'&&c!=='\n'&&indent>=4&&(previousBlank||previousIndented)&&!tagFence&&!depth)indented=true
      if(!depth&&!indented&&(c==='`'||c==='~')){
        if(!tagFence&&slashes%2===1){out+=c;progress(c);i++;continue}
        let j=i+1;while(j<source.length&&source[j]===c)j++
        if(j===source.length&&!end){held=source.slice(i);break}
        const run=source.slice(i,j),start=lineBlank&&indent<=3
        out+=run
        if(tagFence){closeFence=start&&tagFence===c&&run.length>=fenceWidth}
        else if(start&&run.length>=3){tagFence=c;fenceWidth=run.length;closeFence=false}
        else if(c==='`'&&!ignore.has(run.length)&&ignore.size<32){
          progress(c);inline={width:run.length,body:'',origin:geometry()};i=j;continue
        }
        progress(c);i=j;continue
      }
      if(tagFence||indented){
        out+=c
        if(closeFence&&c==='\n'){tagFence='';fenceWidth=0;closeFence=false}
        else if(closeFence&&c!==' '&&c!=='\t'&&c!=='\r')closeFence=false
        progress(c);i++;continue
      }
      if(c==='<'||c==='\\'){
        const left=source.slice(i,i+tagLimit).toLowerCase(),tag=signs.find(t=>left.startsWith(t))
        if(tag){
          if(tag.includes('/'))depth=Math.max(0,depth-1)
          else{if(!depth&&notes&&!notes.endsWith('\n'))notes+='\n';depth++}
          progress('>');i+=tag.length;continue
        }
        if(i+tagLimit>source.length&&signs.some(t=>t.startsWith(left))){
          if(!end)held=source.slice(i);else put(source.slice(i))
          break
        }
      }
      put(c);progress(c);i++
    }
    if(end)unmatched()
    return {text:out,thinking:notes}
  }
  return {take,state}
}
export function splitVisibleAnswer(raw,complete=true){
  const text=typeof raw==='string'?raw.slice(0,LIMIT):''
  // Legacy ordinary messages need neither tokenization nor cloning.
  if(!/[<\\]/.test(text))return {text,thinking:''}
  const parts=answerStream().take(text,complete)
  return {text:parts.text,thinking:parts.thinking.slice(0,RECORD).trim()}
}
export const reasoningLimit=RECORD
const cache=new WeakMap()
export function projectedText(m){
  if(!m||m.role!=='assistant'||m.plain||m.publicAnswerVersion===1)return m
  const value=typeof m.text==='string'?m.text:'',memo=cache.get(m),end=m.runState!=='running'
  const parts=memo&&memo.value===value&&memo.end===end?memo.parts:splitVisibleAnswer(value,end)
  if(!memo||parts!==memo.parts)cache.set(m,{value,end,parts})
  return parts.text===value&&!parts.thinking?m:{...m,text:parts.text,...(parts.thinking?{thinking:parts.thinking}:{})}
}
export function projectedMessage(m){
  const result=projectedText(m)
  if(!Array.isArray(result?.team)||!result.team.some(r=>r?.thinking||typeof r?.result==='string'&&r.result.includes('<')))return result
  const notes=[result.thinking||'']
  const team=result.team.map((r,i)=>{
    const p=splitVisibleAnswer(r.result),shown=r.thinking||p.thinking
    if(typeof shown==='string'&&shown)notes.push('助手 '+(i+1)+'\n'+shown.slice(0,RECORD))
    const {thinking:unused,...view}=r
    return typeof r.result==='string'?{...view,result:p.text}:view
  })
  const thinking=notes.filter(Boolean).join('\n\n').slice(0,RECORD)
  return {...result,team,...(thinking?{thinking}:{})}
}
