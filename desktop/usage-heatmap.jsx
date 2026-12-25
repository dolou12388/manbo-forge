import React,{useEffect,useMemo,useRef,useState} from 'react'
import {aggregateUsage,availableMonths,calendarRange,dayDetail,intensity} from './usage-aggregate.mjs'

const weekdayLabels=['日','一','二','三','四','五','六']
const description=(detail)=>detail.unknown?detail.date+'：暂无可核实记录（不代表零使用）':
 detail.date+'：已返回消费记录 '+detail.count+' 条，输入 '+detail.input+'，输出 '+detail.output+'，Token '+detail.token+'，费用 '+detail.amount

export function UsageHeatmap({bill,account,loading=false,unavailable=false,now,zone}){
 const scope=account?'account':'key'
 const [period,setPeriod]=useState('year'),[month,setMonth]=useState(''),[hover,setHover]=useState(null),[selected,setSelected]=useState(null)
 const viewport=useRef(null),grid=useRef(null)
 const a=useMemo(()=>aggregateUsage(unavailable?null:bill?.usage,scope,zone,now??Date.now()),[bill,scope,zone,now,unavailable])
 const months=useMemo(()=>availableMonths(a),[a])
 const activeMonth=months.includes(month)?month:months[0]
 const calendar=useMemo(()=>calendarRange(a,period,activeMonth),[a,period,activeMonth])
 const dates=useMemo(()=>calendar.weeks.flat().filter(Boolean),[calendar])
 const visible=new Set(dates.map(day=>day.key))
 const count=Math.max(1,...dates.map(d=>d.record?.count||0))
 // Selection is only a civil date, never retained usage data. Changing the
 // account/bill resets it; every displayed amount is read from this response.
 useEffect(()=>{setSelected(null);setHover(null);setMonth('')},[bill,scope])
 useEffect(()=>{setHover(null);if(period==='year'&&viewport.current)viewport.current.scrollLeft=viewport.current.scrollWidth},[period,a,activeMonth])
 useEffect(()=>{
   const element=viewport.current
   if(period!=='year'||!element||typeof ResizeObserver!=='function')return
   const observer=new ResizeObserver(()=>{element.scrollLeft=element.scrollWidth})
   observer.observe(element);return ()=>observer.disconnect()
 },[period,a.available])
 const fallback=dates.findLast(d=>d.record)?.key||dates.at(-1)?.key
 const day=visible.has(hover)?hover:visible.has(selected)?selected:fallback
 const detail=day?dayDetail(day,a.days.get(day),a.currency):null
 function move(event,key){
   const deltas=period==='year'?{ArrowLeft:-7,ArrowRight:7,ArrowUp:-1,ArrowDown:1}:{ArrowLeft:-1,ArrowRight:1,ArrowUp:-7,ArrowDown:7}
   if(!(event.key in deltas)&&event.key!=='Home'&&event.key!=='End')return
   event.preventDefault()
   const index=dates.findIndex(x=>x.key===key)
   const next=dates[event.key==='Home'?0:event.key==='End'?dates.length-1:Math.min(dates.length-1,Math.max(0,index+deltas[event.key]))]?.key
   if(!next)return
   setSelected(next);setHover(null)
   grid.current?.querySelector('[data-usage-day="'+next+'"]')?.focus()
 }
 function cell(entry,c,r){
   const style=period==='year'?{gridColumn:c+1,gridRow:r+1}:{gridColumn:r+1,gridRow:c+1}
   if(!entry)return <span aria-hidden="true" className="usage-hm-cell outside" style={style} key={c+'-'+r}/>
   const d=dayDetail(entry.key,entry.record,a.currency),label=description(d)
   return <button type="button" key={entry.key} data-usage-day={entry.key} aria-label={label} title={label}
     className={'usage-hm-cell '+intensity(entry.record,count)+(day===entry.key?' active':'')}
     style={style} tabIndex={entry.key===(visible.has(selected)?selected:fallback)?0:-1}
     onMouseEnter={()=>setHover(entry.key)} onFocus={()=>setHover(entry.key)} onBlur={()=>setHover(null)}
     onClick={()=>{setSelected(entry.key);setHover(null)}} onKeyDown={event=>move(event,entry.key)}>
     {period==='month'&&<span>{Number(entry.key.slice(8))}</span>}
   </button>
 }
 const budgetScope=a.scope==='account'?'账号':'当前 API Key'
 return <div className="usage-heatmap" aria-label="使用情况日历">
   <div className="usage-hm-head">
     <div><h3>使用情况</h3><p>{budgetScope} · 已返回消费记录</p></div>
     <div className="usage-hm-switch" aria-label="日历范围">
       <button type="button" id="usage-period-year" aria-pressed={period==='year'} onClick={()=>setPeriod('year')}>近一年</button>
       <button type="button" id="usage-period-month" aria-pressed={period==='month'} onClick={()=>setPeriod('month')}>按月</button>
     </div>
   </div>
   {!a.available?<div className="usage-hm-unavailable" role="status">{loading?'正在读取账单记录…':unavailable?'当前账单无法读取或当前凭证无权限，日用量未核实。':'当前账单未提供可核实的日用量记录。'}</div>:<>
     <div className="usage-hm-range">
       <span>{a.dataStart?'可用记录日期：'+a.dataStart+(a.dataEnd!==a.dataStart?' 至 '+a.dataEnd:''):'本次没有可按日期归类的消费记录'}</span>
       {period==='month'&&<select aria-label="使用情况月份" id="usage-month" value={activeMonth||''} onChange={event=>{setMonth(event.target.value);setSelected(null);setHover(null)}}>{months.map(m=><option key={m} value={m}>{m.slice(0,4)}年{Number(m.slice(5))}月</option>)}</select>}
     </div>
     <div className={'usage-hm-viewport '+period} ref={viewport}>
       {period==='year'?<div className="usage-hm-year">
         <div className="usage-hm-days-labels" aria-hidden="true"><span>日</span><span></span><span>二</span><span></span><span>四</span><span></span><span>六</span></div>
         <div>
           <div className="usage-hm-month-labels" aria-hidden="true" style={{gridTemplateColumns:'repeat('+calendar.weeks.length+',var(--hm-cell))'}}>{calendar.months.map(m=><span key={m.index} style={{gridColumn:m.index+1}}>{m.label}</span>)}</div>
           <div className="usage-hm-grid yearly" ref={grid} style={{gridTemplateColumns:'repeat('+calendar.weeks.length+',var(--hm-cell))'}} onMouseLeave={()=>setHover(null)}>{calendar.weeks.flatMap((week,c)=>week.map((entry,r)=>cell(entry,c,r)))}</div>
         </div>
       </div>:<div className="usage-hm-month">
         <div className="usage-hm-week-labels" aria-hidden="true">{weekdayLabels.map(w=><span key={w}>{w}</span>)}</div>
         <div className="usage-hm-grid monthly" ref={grid} onMouseLeave={()=>setHover(null)}>{calendar.weeks.flatMap((week,c)=>week.map((entry,r)=>cell(entry,c,r)))}</div>
       </div>}
     </div>
     <div className="usage-hm-legend" aria-label="颜色表示本次返回的消费记录条数">
       <span><i className="usage-hm-cell unknown"/> 未核实</span>
       <span>记录少 <i className="usage-hm-cell one"/><i className="usage-hm-cell two"/><i className="usage-hm-cell three"/><i className="usage-hm-cell four"/> 多</span>
     </div>
     {detail&&<div className="usage-hm-detail" id="usage-day-detail" role="status" aria-live="polite">
       <div className="usage-hm-date"><strong>{detail.date}</strong><small>{a.zone}</small></div>
       {detail.unknown?<p>该日未返回可核实的消费记录，不代表零使用。</p>:<dl>
         <div><dt>消费记录</dt><dd>{detail.count} 条</dd></div>
         <div><dt>输入 / 输出 Token</dt><dd>{detail.input} / {detail.output}</dd></div>
         <div><dt>合计 Token</dt><dd>{detail.token}</dd></div>
         <div><dt>记录金额</dt><dd>{detail.amount}</dd></div>
       </dl>}
     </div>}
     <p className="usage-hm-note">本次最多返回 30 条消费记录（{a.returned} 条{a.unplaced?'，'+a.unplaced+' 条日期无法归类':''}），不是完整日账单。未核实日期不计为零；同一天可能还有未返回的请求。颜色仅反映这些记录的条数。{!a.currency?' 费用换算未核实。':''}</p>
   </>}
 </div>
}
