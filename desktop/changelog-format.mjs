// Public release summaries are plain text only. Never interpret paths, links or
// HTML from a feed. A signed but unpresentable legacy note must not block an update.
export const releaseVersion=v=>typeof v==='string'&&/^(?:0|[1-9]\d{0,5})(?:\.(?:0|[1-9]\d{0,5})){2}$/.test(v)
export function compareNoteVersions(a,b){
  const av=a.split('.').map(Number),bv=b.split('.').map(Number)
  return av[0]-bv[0]||av[1]-bv[1]||av[2]-bv[2]
}
const safeText=s=>typeof s==='string'&&s.length>0&&s.length<=200&&!/[\u0000-\u001f\u007f-\u009f\u061c\u200b-\u200f\u2028-\u202e\u2066-\u2069<>]/u.test(s)&&!/(?:[a-z][a-z\d+.-]*:\/\/|javascript:|data:|\]\(|www\.)/i.test(s)
export function noteLines(raw){
  if(typeof raw!=='string'||raw.length>2000)return []
  const lines=raw.replaceAll('\r\n','\n').trim().split('\n').map(line=>line.trim().replace(/^[-*•] +/,'').trim())
  return lines.length<=8&&lines.every(safeText)?lines:[]
}
export function signedNoteLines(version,notes){
  if(!releaseVersion(version))return []
  if(typeof notes==='string')return noteLines(notes)
  if(!Array.isArray(notes))return []
  const same=notes.filter(x=>x?.version===version)
  return same.length===1?noteLines(same[0].note):[]
}
