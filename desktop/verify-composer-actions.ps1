param([string]$BaselineBundle)
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
$root=Split-Path $PSScriptRoot
$stage=Join-Path ([IO.Path]::GetTempPath()) ('forge-actions-'+[guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $stage|Out-Null
$env:FORGE_ACTIONS_FIXTURE=$stage
$env:FORGE_ACTIONS_BASELINE=[int][bool]$BaselineBundle
foreach($f in 'index.html','style.css','workspace.css','team-workspace.css','agent-roster.css','snapshot-dialog.css'){Copy-Item -LiteralPath (Join-Path $PSScriptRoot $f) -Destination $stage}
if($BaselineBundle){Copy-Item -LiteralPath $BaselineBundle -Destination (Join-Path $stage 'ui.js')}
else{& (Get-Command bun.exe -ErrorAction Stop).Source build (Join-Path $PSScriptRoot 'ui.jsx') --target=browser --outfile (Join-Path $stage 'ui.js');if($LASTEXITCODE){throw 'Renderer build failed'}}
$log=Join-Path $stage 'output.log';$err=Join-Path $stage 'error.log'
$p=Start-Process -FilePath (Join-Path $root 'node_modules\electron\dist\electron.exe') -ArgumentList ('"'+(Join-Path $PSScriptRoot 'verify-composer-actions.cjs')+'"') -WorkingDirectory $root -WindowStyle Hidden -RedirectStandardOutput $log -RedirectStandardError $err -PassThru
$null=$p.Handle
if(!$p.WaitForExit(45000)){$p.Kill();throw "Fixture timed out: $stage"}
$p.Refresh();Get-Content -LiteralPath $log,$err -Encoding UTF8
if($p.ExitCode -ne 0 -or !(Test-Path -LiteralPath (Join-Path $stage 'result.json'))){throw "Fixture failed: $stage"}
"Evidence: $stage"
