// Preferences and endpoint facts are scoped to the authenticated profile.
// Only exact, authorized model IDs with an explicit POST /v1/responses can opt in.
export const protocolPreference=db=>db?.protocolPreferences?.[db.profile]==='responses'?'responses':'chat'
export function catalogResponses(row,endpoints){
  if(!Array.isArray(row?.supported_endpoint_types)||row.supported_endpoint_types.length>32||!endpoints||typeof endpoints!=='object')return false
  return row.supported_endpoint_types.some(key=>typeof key==='string'&&Object.hasOwn(endpoints,key)&&endpoints[key]?.method==='POST'&&endpoints[key]?.path==='/v1/responses')
}
const scope=db=>JSON.stringify([db.profile,db.account?.user?.group||db.account?.group||null])
export function refreshProtocolFacts(db,allowed,rows){
  const eligible=new Set(allowed),seen=new Set(),dups=new Set(),ids=[]
  for(const row of Array.isArray(rows)?rows:[]){
    if(!eligible.has(row?.model_name))continue
    if(seen.has(row.model_name))dups.add(row.model_name)
    seen.add(row.model_name)
    if(row.responsesSupported===true)ids.push(row.model_name)
  }
  db.protocolFacts={scope:scope(db),responses:ids.filter(id=>!dups.has(id)),checkedAt:Date.now()}
}
export function protocolStatus(db,model,mode=protocolPreference(db)){
  if(mode==='chat')return ''
  if(mode!=='responses')return '对话协议无效'
  if(db.account||String(db.key||'').startsWith('mba_'))return '当前设备授权不包含 Responses 协议；请选择 Chat，或使用支持 Responses 的 API Key。'
  if(!db.key||!db.models?.includes(model)||db.protocolFacts?.scope!==scope(db)||!db.protocolFacts?.responses?.includes(model))return '当前模型未获 ManboAPI 目录确认支持 Responses，请刷新模型、切换模型或手动选择 Chat。'
  return ''
}
export function requireProtocol(db,model){
  const mode=protocolPreference(db),why=protocolStatus(db,model,mode)
  if(why)throw Error(why)
  return mode
}
