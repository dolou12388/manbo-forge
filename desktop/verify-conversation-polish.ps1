param([switch]$Baseline)
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
$root=Split-Path $PSScriptRoot
$stage=Join-Path ([IO.Path]::GetTempPath()) ('manbo-composer-ux-'+[guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $stage|Out-Null
$env:MANBO_COMPOSER_UX=$stage
if($Baseline){$env:MANBO_COMPOSER_BASELINE='1'}else{$env:MANBO_COMPOSER_BASELINE='0'}
foreach($f in 'index.html','style.css','workspace.css','team-workspace.css','agent-roster.css','snapshot-dialog.css'){Copy-Item -LiteralPath (Join-Path $PSScriptRoot $f) -Destination $stage}
& (Get-Command bun.exe -ErrorAction Stop).Source build (Join-Path $PSScriptRoot 'ui.jsx') --target=browser --outfile (Join-Path $stage 'ui.js')
if($LASTEXITCODE){throw 'UI fixture build failed'}
$out=Join-Path $stage 'result.log';$err=Join-Path $stage 'error.log'
$p=Start-Process -FilePath (Join-Path $root 'node_modules\electron\dist\electron.exe') -ArgumentList ('"'+(Join-Path $PSScriptRoot 'verify-conversation-polish.cjs')+'"') -WorkingDirectory $root -WindowStyle Hidden -RedirectStandardOutput $out -RedirectStandardError $err -PassThru
$null=$p.Handle
if(!$p.WaitForExit(85000)){throw "UI fixture timeout: $stage"}
$p.Refresh();Get-Content -LiteralPath $out,$err -Encoding UTF8
if($p.ExitCode -ne 0 -or !(Select-String -LiteralPath $out -SimpleMatch 'COMPOSER UX OK' -Quiet)){throw "UI fixture failed: $stage"}
"Evidence: $stage"
