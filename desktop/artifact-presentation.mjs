import {diffLines} from 'diff'
import {privateResearchText} from './research-sources.mjs'

// Metadata and previews stay outside the chat/SDK transcript. Only a fixed
// structural vocabulary survives HTML conversion; no original attributes,
// style, URLs, plug-ins or scripts reach the document.
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c])
const cap=192*1024
function srcText(b){
  if(b.length>cap)throw Error('此版本过大，无法在限定时间内比较')
  const u=new Uint8Array(b)
  const enc=u[0]===255&&u[1]===254?'utf-16le':u[0]===254&&u[1]===255?'utf-16be':'utf-8'
  try{return new TextDecoder(enc,{fatal:true}).decode(u).replace(/\r\n?/g,'\n')}catch{throw Error('此版本不是可比较的文本')}
}
export function visibleArtifactText(p){
  return [p.text,...(p.grid?.rows||[]).flat(),...(p.sections||[]).map(x=>x.text),...(p.blocks||[]).map(x=>x.text)].filter(x=>typeof x==='string').join('\n')
}
export function checkedPreview(p,secrets){
  if(!p||!['text','code','html','image','pdf','document'].includes(p.kind))throw Error('成果格式不可预览')
  if(privateResearchText(visibleArtifactText(p),secrets))throw Error('此成果含敏感信息，不能预览或导出')
  return p
}
export function compareArtifactText(before,after){
  const a=typeof before==='string'?before:srcText(before),b=typeof after==='string'?after:srcText(after)
  if(a.length>cap||b.length>cap)throw Error('此版本过大，无法在限定时间内比较')
  const diff=diffLines(a,b,{timeout:120,maxEditLength:3072,stripTrailingCr:true})
  if(!diff)return {lines:[],truncated:true}
  const lines=[];let truncated=false,units=0
  outer:for(const h of diff){
    const kind=h.added?'add':h.removed?'remove':'same'
    let parts=h.value.split('\n');if(h.value.endsWith('\n'))parts.pop()
    for(const item of parts){
      if(lines.length>=1500||units>=100000){truncated=true;break outer}
      if(item.length>1800)truncated=true
      const text=item.slice(0,1800);units+=text.length;lines.push({kind,text})
    }
  }
  return {lines,truncated}
}
const img=p=>typeof p.dataUrl==='string'&&/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z\d+/]+=*$/.test(p.dataUrl)&&p.dataUrl.length<24*1024*1024?'<img alt="" src="'+p.dataUrl+'">':''
const allowed=new Set('div section article main header footer h1 h2 h3 h4 h5 h6 p ul ol li pre code blockquote strong em b i span small br hr table thead tbody tfoot tr td th caption'.split(' '))
function semantic(node,depth=0){
  if(depth>30||node==null)return ''
  if(typeof node==='string')return esc(node)
  if(Array.isArray(node))return node.map(n=>semantic(n,depth+1)).join('')
  const raw=node.tag||node.type
  if(raw==='text'||raw==='#text')return esc(node.text??node.value)
  const tag=allowed.has(raw)?raw:'span'
  return '<'+tag+'>'+esc(node.text||'')+semantic(node.children||[],depth+1)+'</'+tag+'>'
}
export function artifactDocument(p){
  const content=p.kind==='image'?img(p):p.kind==='pdf'?(img(p)+'<p>'+Number(p.page)+' / '+Number(p.pageCount)+'</p>'):
    p.kind==='html'?(p.tree?semantic(p.tree):(p.blocks||[]).map(b=>semantic({tag:({quote:'blockquote',row:'p'})[b.type]||b.type,text:b.text})).join('')):
    p.kind==='document'?(p.sections||[]).map(x=>'<section><h3>'+esc(x.label)+'</h3><pre>'+esc(x.text)+'</pre></section>').join(''):'<pre>'+esc(p.text)+'</pre>'
  const warnings=(p.warnings||[]).map(w=>'<p role="note">'+esc(w)+'</p>').join('')
  return '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data:; style-src \'unsafe-inline\'; base-uri \'none\'; form-action \'none\'; object-src \'none\'"><title>'+esc(p.name)+'</title><style>body{font:16px/1.6 system-ui,sans-serif;margin:24px auto;padding:0 28px;max-width:1050px;color:#262626;overflow-wrap:anywhere}pre{white-space:pre-wrap;font:14px/1.6 ui-monospace,monospace}img{display:block;max-width:100%;height:auto;margin:auto}table{border-collapse:collapse}td,th{border:1px solid #ccc;padding:4px 8px}blockquote{border-left:3px solid #bbb;padding-left:1em}p{margin:.55em 0}</style></head><body>'+warnings+content+'</body></html>'
}

// A saved export is linked to a particular source version, never to the
// current contents of the destination or the latest version of its source.
export async function openExportVersion(broker,sessionId,turnId,versionId,active){
  const unavailable={error:'无法核验该交付版本，未打开当前文件。'}
  const catalog=await broker.list(sessionId)
  if(!active()||!versionId||!turnId||!Array.isArray(catalog?.items))return unavailable
  const hits=catalog.items.filter(item=>['studio','generated'].includes(item.source)&&
    item.versions.some(v=>v.turnId===turnId&&v.id===versionId))
  if(hits.length!==1)return unavailable
  const result=await broker.open(sessionId,hits[0].id,versionId)
  return result?.ok?result:unavailable
}
