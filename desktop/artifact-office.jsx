import React,{useState,useMemo,useRef,useLayoutEffect} from 'react'
import {columnName,worksheetGrid} from './artifact-grid.mjs'

export function Grid({grid}){
  const [start,setStart]=useState(0),[left,setLeft]=useState(0),box=useRef(null)
  const {rows,columns}=grid
  const width=columns?columns.length:rows.reduce((n,row)=>Math.max(n,row.length),0)
  const labels=Array.from({length:Math.min(24,width-left)},(_,i)=>columns?columns[left+i]:columnName(left+i+1))
  useLayoutEffect(()=>{box.current?.scrollTo(0,0)},[start,left])
  function range(total,offset,size,set,unit){
    return total>size&&<div className="af-grid-range">
      <button disabled={!offset} onClick={()=>set(offset-size)}>上一组{unit}</button>
      <span>{offset+1}–{Math.min(total,offset+size)} / {total}</span>
      <button disabled={offset+size>=total} onClick={()=>set(offset+size)}>下一组{unit}</button>
    </div>
  }
  return <div className="af-grid">
    {grid.partial&&<div className="af-notice">仅显示预算内的完整记录，可切到原文查找其余内容。</div>}
    {range(rows.length,start,80,setStart,'行')}{range(width,left,24,setLeft,'列')}
    {rows.length?<div className="af-grid-box" ref={box}><table aria-label="表格内容">
      <thead><tr><th scope="col">#</th>{labels.map(c=><th scope="col" key={c}>{c}</th>)}</tr></thead>
      <tbody>{rows.slice(start,start+80).map((row,i)=><tr key={i}>
        <th scope="row">{columns?row.number:start+i+1}</th>
        {labels.map((c,j)=><td key={c}>{columns?row.cells.get(c):row[left+j]}</td>)}
      </tr>)}</tbody></table></div>:<div className="af-notice">没有可显示的单元格。</div>}
  </div>
}
export function Office({value}){
  const [index,setIndex]=useState(0),[raw,setRaw]=useState(false)
  const {sections,format}=value,part=sections[index]
  const sheet=format==='xlsx',slides=['pptx','ppt'].includes(format)
  const grid=useMemo(()=>sheet&&part?worksheetGrid(part.text):null,[sheet,part])
  const unit=sheet?'工作表':slides?'幻灯片':'章节'
  function go(i){setIndex(i);setRaw(false)}
  if(!part)return <p>没有可显示的文字。</p>
  return <div className="af-office-reader">
    <div className="af-pages">
      <button aria-label={'上一'+unit} disabled={!index} onClick={()=>go(index-1)}>‹</button>
      <select id="artifact-section" aria-label={unit} value={index} onChange={e=>go(Number(e.target.value))}>
        {sections.map((s,i)=><option key={i} value={i}>{s.label}</option>)}
      </select>
      <output>{index+1} / {sections.length}</output>
      <button aria-label={'下一'+unit} disabled={index===sections.length-1} onClick={()=>go(index+1)}>›</button>
      {grid&&<button onClick={()=>setRaw(!raw)}>{raw?'表格':'文字'}</button>}
    </div>
    {sheet&&!grid&&<div className="af-notice">无法可靠定位单元格，已显示提取文字。</div>}
    {grid&&!raw?<Grid key={index} grid={grid}/>:<article className="af-paper af-office" key={index} aria-label="文档文字预览">
      <section><h3>{part.label}</h3><pre>{part.text||'本节没有可提取的文字。'}</pre></section>
    </article>}
  </div>
}
