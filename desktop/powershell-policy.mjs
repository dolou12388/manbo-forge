import {spawn,spawnSync} from 'node:child_process'
import path from 'node:path'
import {createHash} from 'node:crypto'

// The OS parser sees the command as stdin DATA; it never runs model code.
// This bounded proof is needed only for ambiguous credential-name mentions
// and for metadata-only continuation after a denial, not ordinary commands.
const parser = String.raw`
$ErrorActionPreference='Stop'
[Console]::InputEncoding=[Text.Encoding]::UTF8
$source=[Console]::In.ReadToEnd()
$tokens=$null;$errors=$null
$ast=[System.Management.Automation.Language.Parser]::ParseInput($source,[ref]$tokens,[ref]$errors)
function Is($n,$t){$null -ne $n -and $n.GetType().Name -eq $t}
$all=@($ast.FindAll({param($n) $true},$true))
$bad=$errors.Count -gt 0
# Closed, metadata-only grammar for the exceptional proof. No arbitrary child
# process, dynamic invocation, arbitrary method, provider/session or write.
$commands=@{
 'get-childitem'=@('literalpath','path','force','erroraction','recurse','depth','file','directory','name','hidden','attributes','filter')
 'get-item'=@('literalpath','path','force','erroraction')
 'get-location'=@()
 'get-ciminstance'=@('classname','filter','erroraction')
 'select-object'=@('property','first','last','skip','unique','expandproperty')
 'where-object'=@('filterscript','property','eq','ne','gt','ge','lt','le','match','notmatch')
 'sort-object'=@('property','descending','ascending','unique')
 'format-table'=@('property','autosize','wrap','hidetableheaders')
 'foreach-object'=@('process')
 'measure-object'=@('property','sum','average','minimum','maximum','line','word','character')
 'write-output'=@('inputobject','noenumerate')
 'new-object'=@()
}
$methods=@('Push','Pop','Add','EnumerateFileSystemInfos','GetEnumerator','Substring','Split','ToString','Round','AddSeconds','Contains')
$types=@('System.Collections.Generic.Stack[object]','System.Collections.Generic.Stack[System.IO.DirectoryInfo]','System.Collections.Generic.HashSet[string]','System.Collections.Generic.List[object]','System.Collections.Generic.List[string]')
$allowedTypes=@('math','datetime','long','int','string','bool','void','pscustomobject','IO.FileAttributes','IO.DirectoryInfo','System.IO.DirectoryInfo')
$badAst=@('FunctionDefinitionAst','TypeDefinitionAst','UsingStatementAst','DataStatementAst','TrapStatementAst','FileRedirectionAst','MergingRedirectionAst','DynamicKeywordStatementAst','ExitStatementAst','ReturnStatementAst','ConfigurationDefinitionAst','UsingExpressionAst')
foreach($n in $all){
 if($badAst -contains $n.GetType().Name){$bad=$true}
 if(Is $n 'VariableExpressionAst'){
   $v=$n.VariablePath.UserPath
   if($v -match ':' -and $v -notmatch '^env:(USERPROFILE|LOCALAPPDATA|APPDATA|TEMP|TMP|SystemRoot|HOMEDRIVE|HOMEPATH)$'){$bad=$true}
 }
 if(Is $n 'CommandAst'){
   $name=$n.GetCommandName()
   if(-not $name -or $n.InvocationOperator.ToString() -ne 'Unknown' -or -not $commands.ContainsKey($name.ToLowerInvariant())){$bad=$true;continue}
   $e=@($n.CommandElements)
   foreach($p in $e){if((Is $p 'CommandParameterAst') -and $commands[$name.ToLowerInvariant()] -notcontains $p.ParameterName){$bad=$true}}
   if($name -ieq 'New-Object' -and ($e.Count -ne 2 -or -not (Is $e[1] 'StringConstantExpressionAst') -or $types -notcontains $e[1].Value)){$bad=$true}
   if($name -ieq 'Get-CimInstance' -and $n.Extent.Text -notmatch '^Get-CimInstance\s+(?:-ClassName\s+)?Win32_(?:LogicalDisk|Volume|OperatingSystem)(?:\s|$)'){$bad=$true}
 }
 if(Is $n 'InvokeMemberExpressionAst'){
   if(-not (Is $n.Member 'StringConstantExpressionAst') -or $methods -notcontains $n.Member.Value){$bad=$true}
   if($n.Static -and $n.Expression.TypeName.FullName -notin @('math','datetime')){$bad=$true}
 }
 if(Is $n 'TypeExpressionAst'){if($allowedTypes -notcontains $n.TypeName.FullName){$bad=$true}}
 if(Is $n 'TypeConstraintAst'){if($allowedTypes -notcontains $n.TypeName.FullName){$bad=$true}}
}
# Match only static exclusion-array definitions, whose sole direct references
# are membership predicates over Name metadata. All other credential literal
# occurrences remain subject to the existing rule. Never mask all quoted text.
$ranges=@()
if(-not $bad){
 foreach($a in @($all | Where-Object { Is $_ 'AssignmentStatementAst' })){
   if(-not (Is $a.Left 'VariableExpressionAst') -or $a.Operator.ToString() -ne 'Equals'){continue}
   $name=$a.Left.VariablePath.UserPath
   if($name -notmatch '^[A-Za-z_][A-Za-z0-9_]*$'){continue}
   $refs=@($all|Where-Object {(Is $_ 'VariableExpressionAst') -and $_.VariablePath.UserPath -ieq $name})
   if($refs.Count -lt 2){continue}
   $ok=$true
   foreach($v in $refs){
     if($v.Extent.StartOffset -eq $a.Left.Extent.StartOffset){continue}
     $p=$v.Parent
     if(-not (Is $p 'BinaryExpressionAst') -or $p.Operator.ToString() -notin @('Icontains','Ccontains','Inotcontains','Cnotcontains') -or $p.Left.Extent.StartOffset -ne $v.Extent.StartOffset -or -not (Is $p.Right 'MemberExpressionAst') -or $p.Right.Member.Value -ine 'Name'){$ok=$false;break}
   }
   if(-not $ok){continue}
   # Restrict the right side to an array of quoted plain names (no expressions).
   $rhs=$a.Right.Extent.Text
   if($rhs -notmatch '^@\(\s*(?:''[^''\r\n\\/:$;|&()]*''|"[^"\r\n\\/:$;|&()]*")(?:\s*,\s*(?:''[^''\r\n\\/:$;|&()]*''|"[^"\r\n\\/:$;|&()]*"))*\s*\)$'){continue}
   foreach($lit in @($a.Right.FindAll({param($x) $x.GetType().Name -eq 'StringConstantExpressionAst'},$true))){
     $ranges+=@{start=$lit.Extent.StartOffset;end=$lit.Extent.EndOffset}
   }
 }
}
# A following unrelated command may continue after a denial only if the
# separate proof can establish a pure metadata pipeline. No assignments or
# arbitrary loops, new object, instance methods, or external/native calls.
$readOnly= -not $bad
if($readOnly){
 foreach($n in $all){
   if($n.GetType().Name -in @('AssignmentStatementAst','ForEachStatementAst','ForStatementAst','WhileStatementAst','DoWhileStatementAst','DoUntilStatementAst','TryStatementAst','ThrowStatementAst','SwitchStatementAst')){$readOnly=$false}
   if(Is $n 'VariableExpressionAst'){
     if($n.VariablePath.UserPath -notmatch '^(?:_|PSItem|true|false|null|env:(?:USERPROFILE|LOCALAPPDATA|APPDATA|TEMP|TMP|SystemRoot|HOMEDRIVE|HOMEPATH))$'){$readOnly=$false}
   }
   if(Is $n 'StringConstantExpressionAst'){
     if($n.Value -match '^(?:\\\\|//|[A-Za-z][A-Za-z0-9_-]+:|[^:]+::)'){$readOnly=$false}
   }
   if((Is $n 'CommandAst') -and $n.GetCommandName() -in @('New-Object','Write-Output')){$readOnly=$false}
   if((Is $n 'InvokeMemberExpressionAst') -and (-not $n.Static -or $n.Expression.TypeName.FullName -ine 'math' -or $n.Member.Value -ine 'Round')){$readOnly=$false}
   if((Is $n 'UnaryExpressionAst') -and $n.TokenKind.ToString() -match 'PlusPlus|MinusMinus'){$readOnly=$false}
 }
}
@{ranges=@($ranges);readOnly=[bool]$readOnly}|ConvertTo-Json -Compress -Depth 4
`
const cache=new Map()
const invalid=Object.freeze({ranges:[],readOnly:false})
const keyOf=command=>createHash('sha256').update(command).digest('hex')
function remember(key,proof){if(cache.size>=64)cache.delete(cache.keys().next().value);cache.set(key,proof);return proof}
function decode(stdout,command){
 try{
  const v=JSON.parse(stdout)
  if(Array.isArray(v.ranges)&&v.ranges.length<=128&&v.ranges.every(x=>Number.isInteger(x.start)&&Number.isInteger(x.end)&&x.start>=0&&x.end>x.start&&x.end<=command.length))return {ranges:v.ranges,readOnly:v.readOnly===true}
 }catch{}
 return invalid
}
const executable=()=>path.join(process.env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe')
const argv=['-NoLogo','-NoProfile','-NonInteractive','-Command',parser]
const pending=new Map()
// Native UI prewarms this proof asynchronously. The synchronous fallback is
// for direct policy calls and tests, never the ordinary renderer admission.
export function prepareMetadataPowerShell(command){
 if(process.platform!=='win32'||typeof command!=='string'||!command||command.length>8000)return Promise.resolve(invalid)
 const key=keyOf(command)
 if(cache.has(key))return Promise.resolve(cache.get(key))
 if(pending.has(key))return pending.get(key)
 const promise=new Promise(resolve=>{
  let child,stdout='',timer,done=false
  const finish=proof=>{if(done)return;done=true;clearTimeout(timer);resolve(remember(key,proof))}
  try{
    child=spawn(executable(),argv,{windowsHide:true,stdio:['pipe','pipe','ignore']})
    child.stdout.setEncoding('utf8')
    child.stdout.on('data',data=>{stdout+=data;if(stdout.length>32768){child.kill();finish(invalid)}})
    child.on('error',()=>finish(invalid))
    child.on('close',code=>finish(code===0?decode(stdout,command):invalid))
    child.stdin.on('error',()=>{child.kill();finish(invalid)})
    timer=setTimeout(()=>{child.kill();finish(invalid)},6000)
    child.stdin.end(command,'utf8')
  }catch{finish(invalid)}
 }).finally(()=>pending.delete(key))
 pending.set(key,promise);return promise
}
export function inspectMetadataPowerShell(command){
 if(process.platform!=='win32'||typeof command!=='string'||!command||command.length>8000)return invalid
 const key=keyOf(command)
 if(cache.has(key))return cache.get(key)
 let proof=invalid
 try{
   const r=spawnSync(executable(),argv,{input:command,encoding:'utf8',windowsHide:true,timeout:6000,maxBuffer:32768})
   if(r.status===0)proof=decode(r.stdout,command)
 }catch{}
 return remember(key,proof)
}
export function maskProvenExclusions(command){
 let result=command
 for(const r of inspectMetadataPowerShell(command).ranges.slice().sort((a,b)=>b.start-a.start))result=result.slice(0,r.start)+' '.repeat(r.end-r.start)+result.slice(r.end)
 return result
}