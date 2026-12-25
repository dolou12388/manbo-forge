# Isolated context / project memory renderer fixture, no real model or account.
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
$root=Split-Path $PSScriptRoot
$dir=Join-Path $env:TEMP ('manbo-context-ui-'+[guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $dir | Out-Null
$prev=$env:MANBO_CONTEXT_UI_FIXTURE
try{
 $env:MANBO_CONTEXT_UI_FIXTURE=$dir
 foreach($f in 'index.html','style.css','workspace.css','team-workspace.css','agent-roster.css'){Copy-Item -LiteralPath (Join-Path $PSScriptRoot $f) -Destination $dir}
 $bun=(Get-Command bun.exe -ErrorAction Stop).Source
 & $bun build (Join-Path $PSScriptRoot 'ui.jsx') --target=browser --outfile (Join-Path $dir 'ui.js')
 if($LASTEXITCODE){throw 'Context UI build failed'}
 $out=Join-Path $dir 'ui.log';$err=Join-Path $dir 'ui.err'
 $p=Start-Process -FilePath (Join-Path $root 'node_modules\electron\dist\electron.exe') -ArgumentList ('"'+(Join-Path $PSScriptRoot 'verify-context-memory-renderer.cjs')+'"') -WorkingDirectory $root -WindowStyle Hidden -RedirectStandardOutput $out -RedirectStandardError $err -PassThru
 $null=$p.Handle
 if(!$p.WaitForExit(85000)){$p.Kill();throw "Context UI fixture timeout: $dir"}
 $p.Refresh();Get-Content -LiteralPath $out,$err -Encoding UTF8
 if($p.ExitCode -ne 0 -or !(Select-String -LiteralPath $out -SimpleMatch 'CONTEXT MEMORY RENDERER OK' -Quiet)){throw "Context UI fixture failed: $dir"}
 "Synthetic screenshots and logs: $dir"
}finally{[Environment]::SetEnvironmentVariable('MANBO_CONTEXT_UI_FIXTURE',$prev,'Process')}
