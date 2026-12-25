// Daily activity is derived only from the authenticated response's returned
// consumption rows. This API provides no day coverage, pagination guarantee,
// or historical aggregate: a blank date is unknown, never a zero-use day.
export const MAX_USAGE_ROWS=30
const DAY=86400000
const int=(value,min=0,max=Number.MAX_SAFE_INTEGER)=>Number.isSafeInteger(value)&&value>=min&&value<=max
export function usageInteger(value){
 if(typeof value==='string'&&/^(?:0|[1-9]\d{0,15})$/.test(value))value=Number(value)
 return int(value)?value:null
}
const positive=value=>typeof value==='number'&&Number.isFinite(value)&&value>0
function validTime(time,checkedAt){
 return int(time,1,8640000000000000)&&time<=checkedAt+300000
}
export function usageCurrency(settings){
 if(!settings||!positive(settings.quota_per_unit))return null
 const unit=settings.quota_per_unit,type=settings.quota_display_type
 if(type==='USD')return {unit,multiplier:1,symbol:'$'}
 if(type==='CNY'&&positive(settings.usd_exchange_rate))return {unit,multiplier:settings.usd_exchange_rate,symbol:'¥'}
 if(type==='CUSTOM'&&positive(settings.custom_currency_exchange_rate)&&typeof settings.custom_currency_symbol==='string'&&
   settings.custom_currency_symbol.trim()&&settings.custom_currency_symbol.length<=12&&!/[\x00-\x1f\x7f\p{Cf}]/u.test(settings.custom_currency_symbol))
   return {unit,multiplier:settings.custom_currency_exchange_rate,symbol:settings.custom_currency_symbol}
 return null
}
// Accept numeric fields, not descriptions, formatted display prices, inferred
// token costs or opaque log contents. Never persist another account's rows.
export function usageLedger(items,info,scope,checkedAt=Date.now()){
 if(!Array.isArray(items)||!['account','key'].includes(scope)||!int(checkedAt,1,8640000000000000))return null
 const rows=items.slice(0,MAX_USAGE_ROWS).map(row=>{
  const seconds=usageInteger(row?.created_at),time=seconds===null?null:seconds*1000
  return {time:validTime(time,checkedAt)?time:null,input:usageInteger(row?.prompt_tokens),output:usageInteger(row?.completion_tokens),quota:usageInteger(row?.quota)}
 })
 return {scope,checkedAt,limit:MAX_USAGE_ROWS,rows,currency:usageCurrency(info)}
}
export function timezoneInfo(zone){
 try{const formatter=new Intl.DateTimeFormat('en-CA',{timeZone:zone||undefined,calendar:'gregory',numberingSystem:'latn',year:'numeric',month:'2-digit',day:'2-digit'});return {zone:formatter.resolvedOptions().timeZone,formatter}}
 catch{return timezoneInfo('UTC')}
}
export function civilDate(time,formatter){
 if(!Number.isFinite(time))return null
 try{
  const parts=Object.fromEntries(formatter.formatToParts(new Date(time)).map(p=>[p.type,p.value]))
  const key=parts.year.padStart(4,'0')+'-'+parts.month+'-'+parts.day
  return /^\d{4}-\d{2}-\d{2}$/.test(key)?key:null
 }catch{return null}
}
const ordinal=key=>{
 if(typeof key!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(key))return NaN
 const n=Date.parse(key+'T00:00:00Z')
 return Number.isFinite(n)&&new Date(n).toISOString().slice(0,10)===key?n/DAY:NaN
}
const keyAt=n=>new Date(n*DAY).toISOString().slice(0,10)
const weekday=n=>new Date(n*DAY).getUTCDay()
const monthKey=key=>key.slice(0,7)
const monthShift=(month,offset)=>{const [y,m]=month.split('-').map(Number);return new Date(Date.UTC(y,m-1+offset,1)).toISOString().slice(0,7)}
const number=x=>x.toLocaleString('zh-CN')
function totals(values){
 let value=0,known=0,overflow=false
 for(const x of values)if(int(x)){known++;if(!overflow){value+=x;if(!int(value))overflow=true}}
 return {known,missing:values.length-known,value:known&&!overflow?value:null,overflow}
}
function combine(a,b,totalRows){
 if(a.value===null&&b.value===null)return {known:0,missing:totalRows,value:null,overflow:a.overflow||b.overflow}
 const sum=(a.value??0)+(b.value??0)
 return {known:Math.min(a.known,b.known),missing:Math.max(a.missing,b.missing),value:!a.overflow&&!b.overflow&&int(sum)?sum:null,overflow:a.overflow||b.overflow||!int(sum)}
}
export function aggregateUsage(usage,scope,zone,now=Date.now()){
 const tz=timezoneInfo(zone),today=civilDate(now,tz.formatter)
 const empty={available:false,scope,zone:tz.zone,today,checkedAt:null,dataStart:null,dataEnd:null,returned:0,unplaced:0,days:new Map(),currency:null,months:[]}
 if(!usage||usage.scope!==scope||!Array.isArray(usage.rows)||usage.rows.length>MAX_USAGE_ROWS||usage.limit!==MAX_USAGE_ROWS||!validTime(usage.checkedAt,now))return empty
 const groups=new Map()
 let unplaced=0
 for(const row of usage.rows){
   const day=row&&validTime(row.time,usage.checkedAt)?civilDate(row.time,tz.formatter):null
   if(!day||!Number.isFinite(ordinal(day))||day>today){unplaced++;continue}
   if(!groups.has(day))groups.set(day,[])
   groups.get(day).push(row)
 }
 const keys=[...groups.keys()].sort(),days=new Map()
 for(const key of keys){
   const rows=groups.get(key),input=totals(rows.map(r=>r.input)),output=totals(rows.map(r=>r.output)),quota=totals(rows.map(r=>r.quota))
   days.set(key,{key,count:rows.length,input,output,token:combine(input,output,rows.length),quota})
 }
 const currency=usage.currency&&positive(usage.currency.unit)&&positive(usage.currency.multiplier)&&typeof usage.currency.symbol==='string'&&usage.currency.symbol.length>0&&usage.currency.symbol.length<=12&&!/[\x00-\x1f\x7f\p{Cf}]/u.test(usage.currency.symbol)?usage.currency:null
 return {...empty,available:true,checkedAt:usage.checkedAt,returned:usage.rows.length,unplaced,days,currency,dataStart:keys[0]??null,dataEnd:keys.at(-1)??null,months:[...new Set(keys.map(monthKey))]}
}
export function calendarRange(aggregate,period='year',selectedMonth){
 if(!Number.isFinite(ordinal(aggregate.today)))return {weeks:[],months:[],start:null,end:null}
 const current=monthKey(aggregate.today),validMonth=typeof selectedMonth==='string'&&/^\d{4}-(?:0[1-9]|1[0-2])$/.test(selectedMonth)&&selectedMonth<=current
 const month=period==='month'&&validMonth?selectedMonth:current
 const start=period==='month'?month+'-01':monthShift(current,-11)+'-01'
 const end=period==='month'&&month!==current?keyAt(ordinal(monthShift(month,1)+'-01')-1):aggregate.today
 const a=ordinal(start),b=ordinal(end)
 if(!Number.isFinite(a)||!Number.isFinite(b)||a>b)return {weeks:[],months:[],start:null,end:null}
 // Display a bounded calendar, DST-independent civil dates. Out-of-window
 // padding/future cells are distinct from unknown days within that window.
 const first=a-weekday(a),last=b+(6-weekday(b)),weeks=[],months=[]
 for(let n=first;n<=last;n+=7){
   const week=[]
   for(let i=0;i<7;i++){
     const day=n+i,key=keyAt(day),inside=day>=a&&day<=b
     week.push(inside?{key,record:aggregate.days.get(key)||null}:null)
   }
   weeks.push(week)
   const newMonth=week.find(d=>d&&d.key.endsWith('-01'))
   if(newMonth)months.push({index:weeks.length-1,label:Number(newMonth.key.slice(5,7))+'月'})
 }
 return {weeks,months,start,end}
}
export function availableMonths(aggregate){
 if(!aggregate.today)return []
 const current=monthKey(aggregate.today)
 const options=new Set([...aggregate.months,current])
 for(let i=1;i<12;i++)options.add(monthShift(current,-i))
 return [...options].filter(x=>x<=current).sort().reverse()
}
export function amountLabel(quota,currency){
 if(!currency||quota?.value===null||quota?.value===undefined)return '未核实'
 const amount=quota.value/currency.unit*currency.multiplier
 if(!Number.isFinite(amount))return '未核实'
 const text=currency.symbol+(amount>0&&amount<0.000001?'<0.000001':amount.toLocaleString('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:6}))
 return text+(quota.missing?'（部分）':'')
}
export function tokenLabel(total){
 if(total?.value===null||total?.value===undefined)return '未核实'
 return number(total.value)+(total.missing?'（部分）':'')
}
export function dayDetail(key,record,currency){
 if(!record)return {date:key,count:'未核实',input:'未核实',output:'未核实',token:'未核实',amount:'未核实',unknown:true}
 return {date:key,count:number(record.count),input:tokenLabel(record.input),output:tokenLabel(record.output),token:tokenLabel(record.token),amount:amountLabel(record.quota,currency),unknown:false}
}
export function intensity(record,max){
 if(!record)return 'unknown'
 if(record.count<=1)return 'one'
 // Use known returned record counts, not fabricated tokens or total requests.
 return record.count===max?'four':record.count>=Math.max(4,Math.ceil(max*.65))?'three':'two'
}
