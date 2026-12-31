// Only user-clickable, absolute web destinations. Never pass a URL with a
// different protocol, embedded credentials, backslashes or control bytes to
// the OS. Local HTML files have a separate host-verified capability API.
export const browserOpenMode=value=>value==='system'?'system':'embedded'
export function webLink(raw){
  if(typeof raw!=='string'||raw.length>2048||!/^https?:\/\//i.test(raw)||/[\\\p{Cc}\p{Cf}\s]/u.test(raw))return null
  try{const u=new URL(raw);return u.hostname&&!u.username&&!u.password&&u.href.length<=2048?u.href:null}catch{return null}
}
