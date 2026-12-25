import {test,expect} from 'bun:test'
import {usageInteger,usageCurrency,usageLedger,aggregateUsage,calendarRange,availableMonths,dayDetail,amountLabel,MAX_USAGE_ROWS} from './usage-aggregate.mjs'
const NOW=Date.parse('2026-12-25T12:00:00Z'),seconds=t=>Date.parse(t)/1000
const USD={quota_per_unit:1000000,quota_display_type:'USD'}
const rows=[
 {created_at:seconds('2026-12-24T20:00:00Z'),prompt_tokens:10,completion_tokens:20,quota:100000,model_name:'synthetic private',content:'DO_NOT_BROKER_LOG_CONTENT'},
 {created_at:seconds('2026-12-25T00:30:00Z'),prompt_tokens:40,completion_tokens:5,quota:200000},
 {created_at:seconds('2026-12-25T10:00:00Z'),prompt_tokens:0,completion_tokens:7,quota:0},
]
const report=(timezone='UTC',scope='account')=>aggregateUsage(usageLedger(rows,USD,'account',NOW),scope,timezone,NOW)
test('exact authenticated sample fields, original quota arithmetic, no formatted amount/log data',()=>{
 const ledger=usageLedger(rows,USD,'account',NOW)
 expect(ledger.rows.length).toBe(3)
 expect(JSON.stringify(ledger)).not.toContain('DO_NOT_BROKER_LOG_CONTENT')
 expect(JSON.stringify(ledger)).not.toContain('synthetic private')
 const a=report('Asia/Shanghai'),d=a.days.get('2026-12-25')
 expect(a.dataStart).toBe('2026-12-25');expect(a.dataEnd).toBe('2026-12-25')
 expect(d.count).toBe(3);expect(d.input.value).toBe(50);expect(d.output.value).toBe(32);expect(d.token.value).toBe(82)
 expect(dayDetail(d.key,d,a.currency)).toMatchObject({count:'3',input:'50',output:'32',token:'82',amount:'$0.30',unknown:false})
 expect(a.days.has('2026-12-24')).toBe(false)
})
test('different timezones bucket by civil calendar date, not UTC string slicing or 24h assumed local day',()=>{
 const utc=report('UTC'),ny=report('America/New_York'),sh=report('Asia/Shanghai')
 expect(utc.days.get('2026-12-24').count).toBe(1);expect(utc.days.get('2026-12-25').count).toBe(2)
 expect(ny.days.get('2026-12-24').count).toBe(2);expect(ny.days.get('2026-12-25').count).toBe(1)
 expect(sh.days.get('2026-12-25').count).toBe(3)
 const spring=Date.parse('2026-03-10T12:00:00Z')
 const a=aggregateUsage(usageLedger([{created_at:seconds('2026-03-08T04:30:00Z')},{created_at:seconds('2026-03-08T08:30:00Z')}],USD,'key',spring),'key','America/New_York',spring)
 expect(a.days.has('2026-03-07')).toBe(true);expect(a.days.has('2026-03-08')).toBe(true)
 expect(report('not/a/real/zone').zone).toBe('UTC')
})
test('missing dates, tokens, quota and unknown currency remain unknown with explicit partial values; actual zero is known',()=>{
 const ledger=usageLedger([{created_at:seconds('2026-12-25T00:30:00Z'),prompt_tokens:0,quota:'0'},{created_at:seconds('2026-12-25T01:30:00Z'),prompt_tokens:3,completion_tokens:'9',quota:'bad'},{created_at:0},{created_at:seconds('2027-01-02T00:00:00Z')}],{quota_display_type:'USD'},'key',NOW)
 const a=aggregateUsage(ledger,'key','UTC',NOW),d=a.days.get('2026-12-25')
 expect(a.unplaced).toBe(2);expect(d.count).toBe(2)
 expect(dayDetail(d.key,d,a.currency)).toMatchObject({input:'3',output:'9（部分）',token:'12（部分）',amount:'未核实'})
 expect(dayDetail('2026-12-24',null,a.currency)).toEqual({date:'2026-12-24',count:'未核实',input:'未核实',output:'未核实',token:'未核实',amount:'未核实',unknown:true})
 expect(usageInteger(null)).toBeNull();expect(usageInteger('')).toBeNull();expect(usageInteger('0')).toBe(0);expect(usageInteger(-1)).toBeNull()
 expect(usageInteger(Number.MAX_SAFE_INTEGER+1)).toBeNull()
 expect(amountLabel({value:0,missing:0},usageCurrency(USD))).toBe('$0.00')
 expect(amountLabel({value:1,missing:0},usageCurrency({quota_per_unit:100000000,quota_display_type:'USD'}))).toBe('$<0.000001')
})
test('currency conversion only with sufficient explicit scale; custom symbols bounded and raw quota summed before conversion',()=>{
 const currency=usageCurrency({quota_per_unit:500000,quota_display_type:'CNY',usd_exchange_rate:7})
 expect(amountLabel({value:100000,missing:0},currency)).toBe('¥1.40')
 expect(usageCurrency({quota_per_unit:500000,quota_display_type:'CNY'})).toBeNull()
 expect(usageCurrency({quota_per_unit:'500000',quota_display_type:'USD'})).toBeNull()
 expect(usageCurrency({quota_per_unit:500000,quota_display_type:'CUSTOM',custom_currency_exchange_rate:2,custom_currency_symbol:'\nunsafe'})).toBeNull()
 expect(amountLabel({value:100000,missing:1},usageCurrency({quota_per_unit:500000,quota_display_type:'CUSTOM',custom_currency_exchange_rate:2,custom_currency_symbol:'CR'}))).toBe('CR0.40（部分）')
})
test('calendar range is presentation only: rolling calendar months and leap/DST correct, missing days never zero',()=>{
 const a=report(),year=calendarRange(a,'year')
 expect(year.start).toBe('2026-01-01');expect(year.end).toBe('2026-12-25')
 const day=year.weeks.flat().find(d=>d?.key==='2026-05-02')
 expect(day.record).toBeNull()
 expect(year.weeks.flat().some(d=>d?.key==='2026-12-26')).toBe(false)
 const leapNow=Date.parse('2024-03-01T11:00:00Z'),leap=aggregateUsage(usageLedger([],USD,'account',leapNow),'account','UTC',leapNow)
 expect(calendarRange(leap,'month','2024-02').weeks.flat().filter(Boolean)).toHaveLength(29)
 expect(calendarRange(leap,'month','2024-02').weeks.flat().at(-1)).toBeNull()
 expect(calendarRange(leap,'month','2024-03').weeks.flat().filter(Boolean)).toHaveLength(1)
 expect(leap.available).toBe(true);expect(leap.days.size).toBe(0)
 expect(availableMonths(leap)[0]).toBe('2024-03')
})
test('scope mismatch, absent/oversized sample, bounded rows and no cross-login stale values',()=>{
 expect(report('UTC','key').available).toBe(false);expect(report('UTC','key').days.size).toBe(0)
 expect(aggregateUsage(null,'key','UTC',NOW).available).toBe(false)
 const capped=usageLedger(Array.from({length:100},()=>rows[0]),USD,'key',NOW)
 expect(capped.rows.length).toBe(MAX_USAGE_ROWS)
 expect(aggregateUsage({...capped,rows:Array.from({length:31},()=>capped.rows[0])},'key','UTC',NOW).available).toBe(false)
 const old=usageLedger([{created_at:seconds('2023-01-02T12:00:00Z'),prompt_tokens:1,completion_tokens:2,quota:4}],USD,'key',NOW)
 const a=aggregateUsage(old,'key','UTC',NOW)
 expect(availableMonths(a)).toContain('2023-01');expect(calendarRange(a,'month','2023-01').weeks.flat().some(d=>d?.key==='2023-01-02'&&d.record.count===1)).toBe(true)
})
