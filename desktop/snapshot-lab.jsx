// Isolated renderer fixture: generated pixels and synthetic source names only. Never shipped.
import React,{useState} from 'react'
import {createRoot} from 'react-dom/client'
import {SnapshotComposer} from './snapshot-dialog.jsx'
const state=window.snapshotFixture={ticket:0,takes:0,cancelled:[],files:[],pause:false,pending:null,raw:null}
window.manbo={capture:{
  async list(session){const t=++state.ticket;return {ticket:'t'+t,sources:['region','window','browser'].map((kind,i)=>({id:'s'+t+'-'+i,kind,label:['测试显示器','示例工作台','示例文档'][i]}))}},
  async take(session,source){state.takes++
    const c=document.createElement('canvas');c.width=320;c.height=180;const g=c.getContext('2d')
    g.fillStyle='#f5f2e8';g.fillRect(0,0,320,180);g.fillStyle='#344036';g.fillRect(0,0,320,34)
    g.fillStyle='#75937c';g.fillRect(20,55,112,104);g.fillStyle='#d2d9cb';g.fillRect(149,55,150,17);g.fillRect(149,86,115,12)
    const blob=await new Promise(r=>c.toBlob(r));const bytes=new Uint8Array(await blob.arrayBuffer());state.raw=bytes
    if(state.pause)await new Promise(r=>state.pending=r)
    return {mime:'image/png',width:320,height:180,bytes}
  },
  async cancel(session,{ticket}){state.cancelled.push([session,ticket])}
}}
function Lab(){
  const [open,setOpen]=useState(true),[session,setSession]=useState('a')
  state.swap=()=>{setSession(old=>old==='a'?'b':'a');setOpen(false)}
  state.open=()=>setOpen(true)
  const attach=async(file)=>{
    if(state.fail){state.fail=false;throw Error('测试：尚未添加。')}
    const im=await createImageBitmap(file),c=document.createElement('canvas');c.width=im.width;c.height=im.height
    const g=c.getContext('2d');g.drawImage(im,0,0);const p=g.getImageData(0,0,c.width,c.height).data
    const sums=[0,0,0]
    for(let n=0;n<p.length;n+=4){if(p[n]===237&&p[n+1]===85&&p[n+2]===59)sums[0]++;if(p[n]===36&&p[n+1]===99&&p[n+2]===206)sums[1]++;if(p[n]===37&&p[n+1]===54&&p[n+2]===47)sums[2]++}
    state.files.push({name:file.name,type:file.type,w:im.width,h:im.height,session,colors:sums});im.close()
  }
  return <main><h1>截图验收</h1>{open&&<SnapshotComposer key={session} sessionId={session} onClose={()=>setOpen(false)} onAttach={attach}/>}</main>
}
createRoot(document.getElementById('root')).render(<Lab/>)
