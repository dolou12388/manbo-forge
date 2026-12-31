import {parseDocument} from 'htmlparser2'
import {randomUUID} from 'node:crypto'
import path from 'node:path'
import {imageTypes} from './artifact-formats.mjs'
import {inspectImage} from './attachments/image-format.mjs'
import {validatePngStream} from './attachments/png-stream.mjs'

const tags=new Set('main header footer nav article section aside div span p strong em b i u small mark s sub sup time abbr blockquote cite pre code kbd h1 h2 h3 h4 h5 h6 br hr ul ol li dl dt dd table caption thead tbody tfoot tr th td colgroup col figure figcaption img button details summary progress meter label output'.split(' '))
const voidTags=new Set(['img','br','hr','col'])
const discard=new Set('iframe frame frameset object embed base svg math template noscript audio video source track canvas'.split(' '))
const attrs=new Set('id class title lang dir role alt width height colspan rowspan scope open hidden start value min max aria-label aria-hidden'.split(' '))
const esc=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const limit=()=>{throw Error('网页结构或资源超过预览限制，请使用静态预览。')}
const ext=p=>path.posix.extname(p).slice(1).toLowerCase()
export function relativeAsset(folder,raw,css=false){
  if(!raw||raw.length>300||/[?#\\:]/.test(raw))return
  let name
  try{name=decodeURIComponent(raw)}catch{return}
  name=name.replace(/^(?:\.\/)+/,'')
  if(/[\\:#?%<>|"*\p{Cc}\p{Cf}]/u.test(name)||name.split('/').some(x=>!x||x.startsWith('.')||x!==x.trim()||x.endsWith('.')))return
  if(css?ext(name)!=='css':!Object.hasOwn(imageTypes,ext(name)))return
  return path.posix.join(folder,name)
}
// Recognize a small declarative subset. Never evaluate scripts or attributes.
function clickAction(code){
  if(code.length>512)return
  const m=/^(this|document\.getElementById\(['"]([\w-]+)['"]\))\s*\.\s*(?:classList\.toggle\(['"]([\w-]+)['"]\)|textContent\s*=\s*(['"])([^'"\\\r\n]{0,180})\4)\s*;?$/.exec(code.trim())
  if(m)return [m[2]||'',m[3]?'toggle':'text',m[3]||m[5]]
}
export function planHtmlPage(source,file){
  if(Buffer.byteLength(source)>1024*1024)limit()
  const root=parseDocument(source),folder=path.posix.dirname(file)
  const requests=new Set(),actions=[],pieces=[],report={blocked:0,missing:0,loaded:0,interactions:0}
  let count=0
  function request(raw,css=false){
    const name=relativeAsset(folder,raw,css)
    if(!name){report.blocked++;return}
    requests.add(name)
    if(requests.size>16)limit()
    return name
  }
  function style(text){
    if(text.length>131072)limit()
    // Inline CSS may request the same restricted image types as img.
    for(const m of text.matchAll(/url\(\s*['"]?([^'")\s]+)['"]?\s*\)/gi))request(m[1])
    return {style:text}
  }
  function walk(nodes,depth=0){
    if(depth>64)limit()
    for(const n of nodes){
      if(++count>12000)limit()
      if(n.type==='text'){pieces.push(esc(n.data));continue}
      const tag=n.name,a=n.attribs||{}
      if(!tag||!Array.isArray(n.children))continue
      if(discard.has(tag)){report.blocked++;continue}
      if(tag==='script'){
        const code=n.children[0]?.data?.trim()||''
        const m=!a.src&&code.length<=768&&/^document\.getElementById\(['"]([\w-]+)['"]\)\.onclick\s*=\s*\(\)\s*=>\s*(.+)$/.exec(code)
        const action=m&&clickAction(m[2])
        if(action)actions.push([m[1],...action])
        else report.blocked++
        continue
      }
      if(tag==='style'){pieces.push('<style>',style(n.children[0]?.data||''),'</style>');continue}
      if(tag==='link'){
        if(a.rel?.toLowerCase()==='stylesheet'){
          const name=request(a.href,true)
          if(name)pieces.push({css:name})
        }else report.blocked++
        continue
      }
      if(tag==='meta'){if(a['http-equiv'])report.blocked++;continue}
      if(tag==='title')continue
      if(!tags.has(tag)&&tag!=='body'){
        if(a.href||tag==='form'||tag==='input')report.blocked++
        walk(n.children,depth+1);continue
      }
      pieces.push('<'+tag)
      for(const [k,v] of Object.entries(a)){
        if(attrs.has(k))pieces.push(' '+k+'="'+esc(v)+'"')
        else if(k==='style')pieces.push(' style="',{...style(v),attribute:true},'"')
        else if(k==='onclick'){
          const action=clickAction(v)
          if(action){pieces.push(' data-action="'+actions.length+'"');actions.push(['',...action])}
          else report.blocked++
        }else if(k.startsWith('on'))report.blocked++
      }
      if(tag==='img'){
        const name=request(a.src)
        if(name)pieces.push({image:name})
      }
      pieces.push('>')
      if(!voidTags.has(tag)){walk(n.children,depth+1);pieces.push('</'+tag+'>')}
    }
  }
  walk(root.children)
  report.interactions=actions.length
  return {requests:[...requests],report,folder,actions,pieces}
}

export async function buildHtmlPage(plan,read){
  const origin='https://'+randomUUID()+'.invalid',nonce=randomUUID(),files=new Map(),links=new Map()
  const report={...plan.report}
  let remaining=6*1024*1024
  for(const name of plan.requests){
    const format=ext(name)
    try{
      const max=Math.min(remaining,format==='css'?131072:2*1024*1024)
      const bytes=read(name,max)
      if(!bytes.length||bytes.length>max)throw Error()
      remaining-=bytes.length
      if(format==='css')links.set(name,new TextDecoder('utf-8',{fatal:true}).decode(bytes))
      else{
        const mime=imageTypes[format],info=inspectImage(bytes,mime)
        if(mime==='image/png')await validatePngStream(info)
        const url=origin+'/'+randomUUID()
        links.set(name,url);files.set(url,{mime,bytes:info.clean})
      }
      report.loaded++
    }catch(e){if(e?.message==='工作区路径不存在')report.missing++;else report.blocked++}
  }
  function css(text,folder){
    if(/@import|image-set\s*\(|\\/.test(text)){report.blocked++;return ''}
    return text.replace(/url\(([^)]*)\)/gi,(_,raw)=>{
      const name=relativeAsset(folder,raw.trim().replace(/^['"]|['"]$/g,''))
      if(name&&links.has(name))return 'url("'+links.get(name)+'")'
      report.blocked++;return 'none'
    }).replaceAll('<','\\3c ')
  }
  const used=new Set()
  const body=plan.pieces.map(p=>{
    if(typeof p==='string')return p
    if(p.image)return links.has(p.image)?' src="'+links.get(p.image)+'"':''
    if(p.css){
      if(used.has(p.css)||!links.has(p.css))return ''
      used.add(p.css)
      return '<style>'+css(links.get(p.css),path.posix.dirname(p.css))+'</style>'
    }
    const value=css(p.style,plan.folder)
    return p.attribute?esc(value):value
  }).join('')
  const data=JSON.stringify(plan.actions).replaceAll('<','\\u003c')
  const script='const actions='+data+';actions.forEach(([id,target,op,value],i)=>{const el=id?document.getElementById(id):document.querySelector("[data-action=\\""+i+"\\"]");if(el)el.addEventListener("click",()=>{const t=target?document.getElementById(target):el;if(t){if(op==="toggle")t.classList.toggle(value);else t.textContent=value}})})'
  const url=origin+'/'+randomUUID()
  const csp="default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; img-src 'self'; style-src 'unsafe-inline'; script-src 'nonce-"+nonce+"'"
  const html='<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>'+body+'<script nonce="'+nonce+'">'+script+'</script></html>'
  if(Buffer.byteLength(html)>3*1024*1024)limit()
  files.set(url,{mime:'text/html; charset=utf-8',bytes:Buffer.from(html)})
  return {url,files,report,csp}
}
