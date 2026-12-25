import {Parser} from 'htmlparser2'

// A reader projection, NOT an HTML sanitizer for later innerHTML. Nothing here
// produces markup. UI renders only a closed vocabulary of nodes as fixed React
// elements with no input-provided attributes, classes, URLs or event handlers.
const tags=new Set('article section div p h1 h2 h3 h4 h5 h6 ul ol li blockquote pre code strong em table caption thead tbody tfoot tr th td br hr sup sub'.split(' '))
const aliases=new Map(Object.entries({b:'strong',i:'em',main:'article',header:'section',footer:'section',aside:'section',figure:'section',figcaption:'p',samp:'code',kbd:'code',dl:'div',dt:'strong',dd:'p'}))
const omit=new Set('head title script noscript style template iframe frame frameset object embed applet svg math form input select option button textarea link meta base img audio video source track picture canvas portal fencedframe xmp plaintext noembed noframes'.split(' '))
const clean=s=>s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g,'')
const MAX_DEPTH=80,MAX_NODES=4096,MAX_CHARS=65536,MAX_EVENTS=90000
const blockNames=new Map(Object.entries({h1:'h1',h2:'h2',h3:'h3',h4:'h3',h5:'h3',h6:'h3',li:'li',blockquote:'quote',pre:'pre',tr:'row',p:'p',caption:'p'}))
function fallback(tree){
  const blocks=[]
  function flatten(n){if(n.tag==='text')return n.text;if(n.tag==='br')return '\n';return n.children.map(flatten).join(n.tag==='tr'?' | ':'')}
  function walk(nodes){
    let plain=''
    const flush=()=>{const text=plain.trim();if(text)blocks.push({type:'p',text});plain=''}
    for(const n of nodes){
      if(n.tag==='text'||['strong','em','code','sup','sub','br'].includes(n.tag)){plain+=flatten(n);continue}
      flush()
      if(blockNames.has(n.tag)){const text=flatten(n).trim();if(text)blocks.push({type:blockNames.get(n.tag),text})}
      else walk(n.children)
    }
    flush()
  }
  walk(tree);return blocks
}
export function projectStaticHtml(source){
  const tree=[],stack=[],parents=[tree]
  let skipped=0,events=0,count=0,chars=0,attributes=0,truncated=false
  const bounded=()=>{if(++events>MAX_EVENTS)throw Error('HTML 结构超出安全阅读限制')}
  const canAdd=()=>{if(count>=MAX_NODES||chars>=MAX_CHARS){truncated=true;return false}return true}
  const parser=new Parser({
    onopentagname(name){attributes=0;if(name.length>256)throw Error('HTML 标签超出安全阅读限制')},
    onattribute(name){bounded();if(++attributes>128||name.length>256)throw Error('HTML 属性超出安全阅读限制')},
    onopentag(name,attrs){
      bounded()
      if(stack.length>=MAX_DEPTH)throw Error('HTML 嵌套层级超出安全阅读限制')
      // Respect hidden and aria-hidden. Never evaluate CSS, even to determine visibility.
      const hidden=!!skipped||omit.has(name)||Object.hasOwn(attrs,'hidden')||String(attrs['aria-hidden']).toLowerCase()==='true'
      const tag=aliases.get(name)||name
      let pushed=false
      if(hidden)skipped++
      else if(tags.has(tag)&&canAdd()){
        const node={tag,children:[]};parents.at(-1).push(node);parents.push(node.children);count++;pushed=true
      }
      stack.push({hidden,pushed})
    },
    onclosetag(){
      bounded()
      const frame=stack.pop();if(frame?.hidden)skipped--;if(frame?.pushed)parents.pop()
    },
    ontext(s){
      bounded();if(skipped||!s||!canAdd())return
      let text=clean(s)
      if(text.length>MAX_CHARS-chars){text=text.slice(0,MAX_CHARS-chars);if(/[\ud800-\udbff]$/.test(text))text=text.slice(0,-1);truncated=true}
      if(!text)return
      chars+=text.length
      const current=parents.at(-1),prev=current.at(-1)
      if(prev?.tag==='text')prev.text+=text
      else{current.push({tag:'text',text});count++}
    }
  },{decodeEntities:true,lowerCaseTags:true,lowerCaseAttributeNames:true,recognizeSelfClosing:true})
  parser.end(source)
  return {tree,blocks:fallback(tree),truncated}
}
