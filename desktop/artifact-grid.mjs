// Bound allocation independently of file size. A quoted newline belongs to its cell.
export function delimitedGrid(text,delimiter){
  const rows=[]
  let row=[],field='',quoted=false,closed=false,count=0
  const partial=()=>({rows,partial:true})
  for(let i=0;i<=text.length;i++){
    if(i>=131072||count>=10000||rows.length>=2000)return partial()
    const c=text[i]
    if(quoted){
      if(c===undefined)return null
      if(c!=='"')field+=c
      else if(text[i+1]==='"'){field+='"';i++}
      else{quoted=false;closed=true}
    }else if(c===delimiter||c==='\r'||c==='\n'||c===undefined){
      if(c===undefined&&!row.length&&!field&&!closed)break
      if(row.length>=256)return partial()
      row.push(field);count++;field='';closed=false
      if(c!==delimiter){
        rows.push(row);row=[]
        if(c==='\r'&&text[i+1]==='\n')i++
      }
    }else if(closed)return null
    else if(c==='"'&&!field)quoted=true
    else field+=c
  }
  return {rows,partial:false}
}
export function columnName(n){
  let s=''
  for(;n>0;n=Math.floor((n-1)/26))s=String.fromCharCode(65+(n-1)%26)+s
  return s
}
// Only project explicit coordinates from the worker. Never expand sparse offsets.
export function worksheetGrid(text){
  const columns=new Set(),rows=[]
  if(!text)return {rows,columns:[]}
  for(const line of text.split('\n')){
    const cells=new Map()
    let number
    for(const field of line.split('\t')){
      const m=/^([A-Z]{1,3})([1-9]\d{0,6}): (.*)$/s.exec(field)
      if(!m||cells.has(m[1])||number&&number!==m[2])return null
      number=m[2];columns.add(m[1]);cells.set(m[1],m[3])
    }
    rows.push({number,cells})
  }
  return {columns:[...columns].sort((a,b)=>a.length-b.length||a.localeCompare(b)),rows}
}
