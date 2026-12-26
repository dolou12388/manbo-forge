import {describe,expect,it} from 'bun:test'
import {COLORS,POINT_LIMIT,blankHistory,drawShape,extendShape,hitShape,meaningful,pointAt,pushHistory,seekHistory,shifted,shapeBounds,startShape,validSnapshotFrame} from './snapshot-shapes.mjs'
const a={x:3,y:4},b={x:90,y:78}
const make=(tool,from=a,to=b)=>extendShape(startShape(tool,from,COLORS[0],120,100),to)
describe('snapshot image-space edits',()=>{
  it('checks bounded PNG dimensions in its declared IPC subarray before bitmap allocation',()=>{
    const a=new Uint8Array(47),b=a.subarray(5,42),v=new DataView(b.buffer,b.byteOffset,b.byteLength)
    ;[0x89504e47,0x0d0a1a0a,13,0x49484452,320,180].forEach((n,i)=>v.setUint32(4*i,n))
    expect(validSnapshotFrame(b,320,180)).toBe(true);expect(validSnapshotFrame(a,320,180)).toBe(false)
    expect(validSnapshotFrame(b,321,180)).toBe(false);expect(validSnapshotFrame(b,4096,4096)).toBe(false)
    v.setUint32(16,0xffffffff);expect(validSnapshotFrame(b,320,180)).toBe(false);expect(validSnapshotFrame(b.subarray(0,24),320,180)).toBe(false)
  })
  it('maps scaled viewport to original pixels (including out-of-frame release)',()=>{
    const r={left:5,top:20,width:100,height:50};expect(pointAt(55,45,r,200,100)).toEqual({x:100,y:50})
    expect(pointAt(999,-3,r,200,100)).toEqual({x:199,y:0});expect(pointAt(0,0,{...r,width:0},200,100)).toBeNull()
    expect(pointAt(NaN,0,r,200,100)).toBeNull()
  })
  it('accepts a reverse rectangle, rejects empty marks and invalid input',()=>{
    const s=make('rect',b,a);expect(meaningful(s)).toBe(true);expect(shapeBounds(s)).toEqual({left:3,top:4,right:90,bottom:78})
    expect(meaningful(make('rect',a,a))).toBe(false);expect(meaningful(make('pen',a,a))).toBe(false)
    expect(startShape('ellipse',a,COLORS[0],100,100)).toBeNull()
  })
  it('preserves a stroke endpoint after bounded decimation',()=>{
    let s=make('pen');for(let i=0;i<4300;i++)s=extendShape(s,{x:i,y:3*i})
    expect(s.points.length).toBeLessThanOrEqual(POINT_LIMIT);expect(s.points[0]).toBe(a);expect(s.points.at(-1)).toEqual({x:4299,y:12897})
  })
  it('selects only matching strokes, with topmost overlapping shape first',()=>{
    const rect=make('rect'),arrow=make('arrow')
    expect(hitShape([rect,arrow],a,1)).toBe(1);expect(hitShape([rect,arrow],{x:30,y:76},2)).toBe(0)
    expect(hitShape([arrow],{x:10,y:70},1)).toBe(-1)
  })
  it('moves non-destructively, constraining all points inside the selected image',()=>{
    const s=make('arrow'),m=shifted(s,-1000,1000,120,100)
    expect(shapeBounds(m)).toEqual({left:0,top:25,right:87,bottom:99});expect(s.points).toEqual([a,b])
  })
  it('has bounded undo, redo, branch replacement and independent editor histories',()=>{
    let h=blankHistory();for(let i=0;i<80;i++)h=pushHistory(h,[i])
    expect(h.items).toHaveLength(33);expect(h.items[h.at]).toEqual([79])
    h=seekHistory(h,-1);expect(h.items[h.at]).toEqual([78]);h=seekHistory(h,1);expect(h.items[h.at]).toEqual([79])
    h=pushHistory(seekHistory(h,-2),['different']);expect(h.items.at(-1)).toEqual(['different']);expect(h.items).not.toContainEqual([79])
    expect(blankHistory()).toEqual({items:[[]],at:0})
  })
  it('renders shapes without drawing selection handles into the exported bitmap',()=>{
    const calls=[],ctx=new Proxy({},{set(o,k,v){o[k]=v;return true},get(o,k){return o[k]??((...args)=>calls.push([k,...args]))}})
    drawShape(ctx,make('rect',b,a));expect(calls).toContainEqual(['strokeRect',3,4,87,74]);expect(calls).not.toContainEqual(['setLineDash'])
    drawShape(ctx,make('arrow'));drawShape(ctx,make('pen'));expect(calls.filter(([key])=>key==='restore')).toHaveLength(3)
  })
})
