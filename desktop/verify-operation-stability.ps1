param([string]$BaselineDir)
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
$root=Split-Path $PSScriptRoot
$stage=Join-Path ([IO.Path]::GetTempPath()) ('forge-operation-'+[guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $stage|Out-Null
$env:FORGE_OPERATION_FIXTURE=$stage
$env:FORGE_OPERATION_BASELINE=[int][bool]$BaselineDir
foreach($f in 'index.html','style.css','workspace.css','team-workspace.css','agent-roster.css','snapshot-dialog.css'){Copy-Item -LiteralPath (Join-Path $PSScriptRoot $f) -Destination $stage}
if($BaselineDir){
 Copy-Item -LiteralPath (Join-Path $BaselineDir 'baseline-ui.js') -Destination (Join-Path $stage 'ui.js')
 Copy-Item -LiteralPath (Join-Path $BaselineDir 'baseline-style.css') -Destination (Join-Path $stage 'style.css')
}else{& (Get-Command bun.exe -ErrorAction Stop).Source build (Join-Path $PSScriptRoot 'ui.jsx') --target=browser --outfile (Join-Path $stage 'ui.js');if($LASTEXITCODE){throw 'Renderer build failed'}}
$log=Join-Path $stage 'output.log';$err=Join-Path $stage 'error.log'
$p=Start-Process -FilePath (Join-Path $root 'node_modules\electron\dist\electron.exe') -ArgumentList ('"'+(Join-Path $PSScriptRoot 'verify-operation-stability.cjs')+'"') -WorkingDirectory $root -WindowStyle Hidden -RedirectStandardOutput $log -RedirectStandardError $err -PassThru
$null=$p.Handle
if(!$p.WaitForExit(90000)){$p.Kill();throw "Fixture timed out: $stage"}
$p.Refresh();Get-Content -LiteralPath $log,$err -Encoding UTF8
if($p.ExitCode -ne 0 -or !(Test-Path -LiteralPath (Join-Path $stage 'result.json'))){throw "Fixture failed: $stage"}
"Evidence: $stage"
