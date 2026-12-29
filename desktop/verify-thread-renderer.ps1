param([switch]$Baseline,[switch]$Long,[switch]$Full)
$env:MANBO_THREAD_LONG=[int]$Long.IsPresent
$env:MANBO_THREAD_FULL=[int]$Full.IsPresent
$ErrorActionPreference='Stop'
$root=Split-Path $PSScriptRoot
$stage=Join-Path ([IO.Path]::GetTempPath()) ('manbo-thread-perf-'+[guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $stage|Out-Null
$env:MANBO_THREAD_PERF=$stage
$env:MANBO_THREAD_BASELINE=[int]$Baseline.IsPresent
foreach($f in 'index.html','style.css','workspace.css','team-workspace.css','agent-roster.css','snapshot-dialog.css'){Copy-Item -LiteralPath (Join-Path $PSScriptRoot $f) -Destination $stage}
& (Get-Command bun.exe -ErrorAction Stop).Source build (Join-Path $PSScriptRoot 'ui.jsx') --target=browser --outfile (Join-Path $stage 'ui.js')
if($LASTEXITCODE){throw 'Could not build real renderer'}
$out=Join-Path $stage 'result.log';$err=Join-Path $stage 'error.log'
$p=Start-Process -FilePath (Join-Path $root 'node_modules\electron\dist\electron.exe') -ArgumentList ('"'+(Join-Path $PSScriptRoot 'verify-thread-renderer.cjs')+'"') -WorkingDirectory $root -WindowStyle Hidden -RedirectStandardOutput $out -RedirectStandardError $err -PassThru
$null=$p.Handle
if(!$p.WaitForExit(110000)){throw "Timeout: $stage"}
$p.Refresh();Get-Content -LiteralPath $out,$err -Encoding UTF8
if($p.ExitCode -ne 0 -or !(Test-Path -LiteralPath (Join-Path $stage 'perf.json'))){throw "Failed: $stage"}
"Evidence: $stage"