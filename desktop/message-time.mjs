// Times are local presentation metadata. Never estimate missing transcript rows
// from a neighbouring turn, a session timestamp, elapsed time or the current clock.
export function messageTime(message){
  const value=message?.createdAt??(message?.role==='assistant'?message.startedAt:null)
  if(!Number.isSafeInteger(value)||value<=0)return null
  const date=new Date(value)
  if(!Number.isFinite(date.getTime()))return null
  const pad=n=>String(n).padStart(2,'0')
  return {iso:date.toISOString(),label:date.getMonth()+1+'月'+date.getDate()+'日 '+pad(date.getHours())+':'+pad(date.getMinutes())}
}
