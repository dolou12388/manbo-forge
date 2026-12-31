// Offsets and query lengths are UTF-16, like String.indexOf and DOM text.
// Keep CRLF and surrogate pairs intact, even on minified single-line files.
export const segmentChars=24576,segmentLines=300
export function textSegment(text,{page=1,query='',hit=1}={}){
  if(!Number.isSafeInteger(page)||page<1||!Number.isSafeInteger(hit)||hit<1||
    typeof query!=='string'||query.length>160||/[\r\n\u0000\ud800-\udfff]/u.test(query))throw Error('无效的文本查找条件')
  const offsets=[0],lines=[1]
  let line=1,start=0,firstLine=1
  for(let i=0;i<text.length;){
    const c=text.charCodeAt(i++)
    if(c===13&&text.charCodeAt(i)===10)i++
    else if(c>=0xd800&&c<=0xdbff&&text.charCodeAt(i)>=0xdc00&&text.charCodeAt(i)<=0xdfff)i++
    if(c===10||c===13)line++
    if(i<text.length&&(i-start>=segmentChars||line-firstLine>=segmentLines)){
      start=i;firstLine=line;offsets.push(i);lines.push(line)
    }
  }
  let total=0,pos=-1,first=-1
  if(query){
    for(let i=text.indexOf(query);i!==-1;i=text.indexOf(query,i+query.length)){
      if(++total===1)first=i
      if(total===hit)pos=i
    }
    if(pos<0){pos=first;hit=1}
    page=1
    while(page<offsets.length&&offsets[page]<=pos)page++
  }
  if(page>offsets.length)throw Error('文本分段已失效')
  const offset=offsets[page-1]
  const end=Math.max(offsets[page]??text.length,pos+query.length)
  return {page,pages:offsets.length,firstLine:lines[page-1],text:text.slice(offset,end),
    total,hit:total?hit:0,match:pos<0?-1:pos-offset,length:query.length}
}
