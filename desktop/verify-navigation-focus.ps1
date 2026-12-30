param([switch]$Baseline,[switch]$ProjectVisual)
$ErrorActionPreference='Stop'
$root=Split-Path $PSScriptRoot
$out=Join-Path ([IO.Path]::GetTempPath()) ('manbo-nav-'+[guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $out | Out-Null
$env:MANBO_NAV_FIXTURE=$out
$env:MANBO_NAV_BASELINE=[int]$Baseline.IsPresent
$env:MANBO_NAV_VISUAL=[int]$ProjectVisual.IsPresent
foreach($f in 'index.html','style.css','workspace.css','team-workspace.css','agent-roster.css','snapshot-dialog.css'){Copy-Item -LiteralPath (Join-Path $PSScriptRoot $f) -Destination $out}
& (Get-Command bun.exe -ErrorAction Stop).Source build (Join-Path $PSScriptRoot 'ui.jsx') --target=browser --outfile (Join-Path $out 'ui.js')
if($LASTEXITCODE){throw 'Could not build renderer'}
$log=Join-Path $out 'result.log';$err=Join-Path $out 'error.log'
$p=Start-Process -FilePath (Join-Path $root 'node_modules\electron\dist\electron.exe') -ArgumentList ('"'+(Join-Path $PSScriptRoot 'verify-navigation-focus.cjs')+'"') -WorkingDirectory $root -WindowStyle Hidden -RedirectStandardOutput $log -RedirectStandardError $err -PassThru
$null=$p.Handle
if(!$p.WaitForExit(60000)){$p.Kill();throw "Navigation fixture timeout: $out"}
$p.Refresh();Get-Content -LiteralPath $log,$err -Encoding UTF8
if($p.ExitCode -ne 0 -or !(Select-String -LiteralPath $log -SimpleMatch 'NAVIGATION OK' -Quiet)){throw "Navigation fixture failed: $out"}
"Evidence: $out"
