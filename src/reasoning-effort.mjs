// Protocol vocabulary only. This list is NOT a model capability catalogue.
export const REASONING_EFFORTS=Object.freeze(['none','minimal','low','medium','high','xhigh'])
export const isReasoningEffort=value=>REASONING_EFFORTS.includes(value)

// Called after nonce-backed SDK request classification on an admitted request
// copy. Never modify the SDK host, model config, native session or checkpoint.
export function applyWireReasoningEffort(body,kind,selected){
  const effort=kind==='primary'?selected:undefined
  if(effort===undefined){
    if(!Object.hasOwn(body,'reasoning_effort'))return false
    delete body.reasoning_effort
  }else{
    if(!isReasoningEffort(effort))throw Error('Invalid reasoning effort')
    if(body.reasoning_effort===effort)return false
    body.reasoning_effort=effort
  }
  return true
}
