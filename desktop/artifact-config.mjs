import {load,JSON_SCHEMA} from 'js-yaml'

const reject=()=>{throw Error('无法生成结构视图')}
export const configFormats=new Set(['json','yaml','yml','toml','xml'])

// A conservative TOML subset. Never reinterpret an unsupported expression as
// a string or silently skip a line. Preserve comments and exact bytes in source.
function simpleToml(source){
  const root=Object.create(null),tables=new Set(),scalars=new WeakSet()
  let table=root
  for(const raw of source.split(/\r\n?|\n/)){
    const line=raw.trim()
    if(!line||line.startsWith('#'))continue
    const header=/^\[([\w-]+(?:\.[\w-]+)*)\]\s*(?:#.*)?$/.exec(line)
    if(header){
      if(tables.has(header[1]))reject()
      tables.add(header[1]);table=root
      for(const key of header[1].split('.')){
        if(Object.hasOwn(table,key)&&(table[key]===null||typeof table[key]!=='object'||scalars.has(table[key])))reject()
        table=table[key]??=Object.create(null)
      }
      continue
    }
    const entry=/^([\w-]+)\s*=\s*(.+)$/.exec(line)
    if(!entry||Object.hasOwn(table,entry[1]))reject()
    let value=entry[2],quote=''
    for(let i=0;i<value.length;i++){
      const c=value[i]
      if(quote==='"'&&c==='\\'){i++;continue}
      if(quote){if(c===quote)quote='';continue}
      if(c==='#'){value=value.slice(0,i).trim();break}
      if(c==='"'||c==="'")quote=c
    }
    if(quote||!value)reject()
    let result
    if(/^'[^']*'$/.test(value))result=value.slice(1,-1)
    else{
      result=JSON.parse(value)
      if(result===null||typeof result==='object'&&!Array.isArray(result))reject()
      if(Array.isArray(result)){
        if(result.some(v=>v===null||typeof v==='object'))reject()
        scalars.add(result)
      }
    }
    table[entry[1]]=result
  }
  return root
}
function xmlTree(source,guard){
  if(/<!\s*(?:DOCTYPE|ENTITY)|<\?xml-stylesheet/i.test(source))reject()
  const root=new DOMParser().parseFromString(source,'application/xml').documentElement
  if(!root||root.localName==='parsererror'||root.getElementsByTagName('parsererror').length)reject()
  function visit(el,depth){
    guard(depth)
    const children=[]
    for(const attr of el.attributes){guard(depth+1);children.push({label:'@'+attr.name,value:attr.value})}
    for(const n of el.childNodes){
      if(n.nodeType===1)children.push(visit(n,depth+1))
      else if((n.nodeType===3||n.nodeType===4)&&n.data.trim()){
        guard(depth+1);children.push({label:'#text',value:n.data})
      }
    }
    return {label:el.nodeName,children}
  }
  return visit(root,0)
}
export function configTree(format,source){
  if(!configFormats.has(format)||source.length>24577)return null
  let count=0
  function guard(depth){if(++count>1500||depth>32)reject()}
  const seen=new WeakSet()
  function visit(label,value,depth){
    guard(depth)
    if(value===undefined||typeof value==='number'&&(!Number.isFinite(value)||Number.isInteger(value)&&!Number.isSafeInteger(value)))reject()
    if(value===null||typeof value!=='object')return {label,value:JSON.stringify(value)}
    if(seen.has(value))reject()
    seen.add(value)
    return {label,children:Object.entries(value).map(([k,v])=>visit(Array.isArray(value)?'['+k+']':k,v,depth+1))}
  }
  try{
    if(format==='xml')return xmlTree(source,guard)
    let data
    if(format==='toml')data=simpleToml(source)
    else if(format==='json')data=JSON.parse(source)
    else{
      if(/(?:^|[\s\[\]{},:])(?:[&*!]|<<\s*:)/m.test(source))return null
      data=load(source,{schema:JSON_SCHEMA})
    }
    return visit(format.toUpperCase(),data,0)
  }catch{return null}
}
