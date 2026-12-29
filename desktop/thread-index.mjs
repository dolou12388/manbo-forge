// Build once per render rather than scanning every artifact for every turn.
export function byTurn(rows,field){
  const groups=new Map()
  for(const row of rows){
    const key=row[field]
    if(!key)continue
    const group=groups.get(key)
    if(group)group.push(row)
    else groups.set(key,[row])
  }
  return groups
}
export function memberPreview(row){
  if(row.status!=='已完成'||typeof row.result!=='string')return row.status
  const text=row.result.trim().replace(/\s+/gu,' ')
  const points=Array.from(text)
  const preview=points.slice(0,144).join('')
  return preview+(points.length>144?'…':'')+(text.endsWith('[报告已截断]')&&points.length>144?' [报告已截断]':'')
}
