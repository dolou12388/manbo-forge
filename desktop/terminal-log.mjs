// Local bounded display only. Never use terminal output to derive a task's
// phase, exit code, identity, authority or automatic follow-up instructions.
export function safeTerminalLog(raw,secrets=[],truncated=false,final=false){
  let text=String(raw??'').slice(-32000)
  if(truncated){const i=text.indexOf('\n');text=i<0?'':text.slice(i+1)}
  if(!final){const i=text.lastIndexOf('\n');text=i<0?'':text.slice(0,i+1)}
  const clean=s=>s.replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\|$)/g,'').replace(/\x1b\[[0-?]*[ -/]*[@-~]/g,'').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g,'')
  text=clean(text)
  for(const secret of secrets)if(typeof secret==='string'&&secret.length>=8){const s=clean(secret);if(s)text=text.replaceAll(s,'[redacted]')}
  return text.replace(/(https?:\/\/)[^/\s@]+:[^/\s@]+@/gi,'$1[redacted]@').replace(/(--(?:password|token|secret|api-key|access-token)\s+)[^\r\n]+/gi,'$1[redacted]').replace(/((?:authorization|proxy-authorization|cookie|set-cookie|(?:api[_-]?key|password|refresh[_-]?token|client[_-]?secret|access[_-]?token|token|secret|passwd|pwd|private[_-]?key))\s*["']?\s*[:=]\s*)[^\r\n]+/gi,'$1[redacted]').replace(/\bBearer\s+\S+/gi,'Bearer [redacted]').replace(/\b(?:sk-|mba_|mbr_|gh[pousr]_|github_pat_)[A-Za-z0-9_.-]{6,}/g,'[redacted]').slice(-16000)
}

// No new execution authority: this only selects an eligible *foreground*
// command for an optional later suggestion. Reject compound PowerShell,
// pipes, interpolation, watch/service/interactive modes and direct scripts.
export function ordinaryLongBuild(args){
  if(!args||args.background!==undefined||args.dependsOnResult!==undefined||typeof args.command!=='string')return false
  const command=args.command.trim()
  if(command.length>500||!/^[a-z0-9 ._:/\\=-]+$/i.test(command)||/(?:^|\s)(?:--?(?:watch|serve|daemon|interactive|shell|debug|keepalive)[\w-]*|watch|serve|daemon|interactive|shell|keepalive)(?:[=\s]|$)/i.test(command))return false
  return /^(?:(?:npm|bun|pnpm|yarn)(?:\.cmd)?\s+(?:test|run\s+(?:build|test|check|lint))|cargo\s+(?:test|check|build)|go\s+(?:test|build)|dotnet\s+(?:test|build)|cmake\s+--build|(?:python(?:3)?\s+-m\s+)?pytest)(?:\s|$)/i.test(command)
}
