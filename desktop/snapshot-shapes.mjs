/* Image-coordinate annotations. No files, source identifiers or network access. */
export const COLORS=['#ed553b','#2463ce','#25362f']
export const SHAPE_LIMIT=64, POINT_LIMIT=1024
// Native capture emits a bounded, freshly encoded PNG. Reject a mismatched frame before decoding it.
export function validSnapshotFrame(bytes,w,h){
  if(!(bytes instanceof Uint8Array)||bytes.length<33||bytes.length>20*1024*1024||!Number.isSafeInteger(w)||!Number.isSafeInteger(h)||w<1||h<1||w>4096||h>4096||w*h>16_000_000)return false
  const a=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength)
  return a.getUint32(0)===0x89504e47&&a.getUint32(4)===0x0d0a1a0a&&a.getUint32(8)===13&&a.getUint32(12)===0x49484452&&a.getUint32(16)===w&&a.getUint32(20)===h
}
const clamp=(v,low,high)=>Math.max(low,Math.min(high,v))
export function pointAt(x,y,box,w,h){
  if(![x,y,box?.left,box?.top,box?.width,box?.height,w,h].every(Number.isFinite)||box.width<=0||box.height<=0||w<=0||h<=0)return null
  return {x:clamp((x-box.left)*w/box.width,0,w-1),y:clamp((y-box.top)*h/box.height,0,h-1)}
}
export const strokeFor=(w,h)=>clamp(Math.min(w,h)/130,2,14)
export function startShape(tool,p,color,w,h){
  if(!p||!['rect','arrow','pen'].includes(tool)||!COLORS.includes(color))return null
  return {tool,color,size:strokeFor(w,h),points:[p,p]}
}
export function extendShape(shape,p){
  if(!shape||!p)return shape
  if(shape.tool!=='pen')return {...shape,points:[shape.points[0],p]}
  let points=shape.points
  const last=points[points.length-1]
  if(Math.hypot(p.x-last.x,p.y-last.y)<Math.max(.5,shape.size*.15))return shape
  // Decimate long strokes rather than leaving the last portion out.
  if(points.length>=POINT_LIMIT)points=points.filter((_,i)=>!(i%2)||i===points.length-1)
  return {...shape,points:[...points,p]}
}
export function shapeBounds(shape){
  const xs=shape.points.map(p=>p.x),ys=shape.points.map(p=>p.y)
  return {left:Math.min(...xs),right:Math.max(...xs),top:Math.min(...ys),bottom:Math.max(...ys)}
}
export function meaningful(shape){
  if(!shape)return false
  const b=shapeBounds(shape),dx=b.right-b.left,dy=b.bottom-b.top
  return shape.tool==='rect'?dx>=2&&dy>=2:Math.hypot(dx,dy)>=2
}
export function shifted(shape,dx,dy,w,h){
  const b=shapeBounds(shape);dx=clamp(dx,-b.left,w-1-b.right);dy=clamp(dy,-b.top,h-1-b.bottom)
  return {...shape,points:shape.points.map(p=>({x:p.x+dx,y:p.y+dy}))}
}
function distance(p,a,b){
  const dx=b.x-a.x,dy=b.y-a.y,t=clamp(((p.x-a.x)*dx+(p.y-a.y)*dy)/(dx*dx+dy*dy||1),0,1)
  return Math.hypot(p.x-a.x-dx*t,p.y-a.y-dy*t)
}
export function hitShape(shapes,p,tol){
  for(let i=shapes.length-1;i>=0;i--){
    const s=shapes[i],b=shapeBounds(s),t=tol+s.size/2
    if(p.x<b.left-t||p.x>b.right+t||p.y<b.top-t||p.y>b.bottom+t)continue
    if(s.tool==='rect'||s.points.slice(1).some((point,j)=>distance(p,s.points[j],point)<=t))return i
  }
  return -1
}
export function drawShape(ctx,shape){
  const pts=shape.points,[a,b]=pts
  ctx.save();ctx.strokeStyle=shape.color;ctx.fillStyle=shape.color;ctx.lineWidth=shape.size
  ctx.lineJoin='round';ctx.lineCap='round';ctx.beginPath()
  if(shape.tool==='rect')ctx.strokeRect(Math.min(a.x,b.x),Math.min(a.y,b.y),Math.abs(b.x-a.x),Math.abs(b.y-a.y))
  else if(shape.tool==='arrow'){
    const dx=b.x-a.x,dy=b.y-a.y,len=Math.hypot(dx,dy),rad=Math.atan2(dy,dx),head=Math.min(shape.size*3.7,len*.5)
    ctx.moveTo(a.x,a.y);ctx.lineTo(b.x,b.y);ctx.stroke()
    ctx.beginPath();ctx.moveTo(b.x,b.y)
    ctx.lineTo(b.x-head*Math.cos(rad-.52),b.y-head*Math.sin(rad-.52))
    ctx.moveTo(b.x,b.y);ctx.lineTo(b.x-head*Math.cos(rad+.52),b.y-head*Math.sin(rad+.52));ctx.stroke()
  }else{
    ctx.moveTo(a.x,a.y);for(const p of pts.slice(1))ctx.lineTo(p.x,p.y);ctx.stroke()
  }
  ctx.restore()
}
export const blankHistory=()=>({items:[[]],at:0})
export function pushHistory(history,shapes){
  const items=[...history.items.slice(0,history.at+1),shapes].slice(-33)
  return {items,at:items.length-1}
}
export function seekHistory(history,delta){return {...history,at:clamp(history.at+delta,0,history.items.length-1)}}
