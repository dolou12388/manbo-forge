param([switch]$Baseline,[switch]$Layers)
$ErrorActionPreference='Stop'
$root=Split-Path -Parent $PSScriptRoot
$stage=Join-Path ([IO.Path]::GetTempPath()) ('forge-scroll-proof-'+[guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $stage|Out-Null
$env:MANBO_SCROLL_FIXTURE=$stage
$env:MANBO_SCROLL_BASELINE=if($Baseline){'1'}else{'0'}
foreach($f in 'index.html','style.css','workspace.css','team-workspace.css','agent-roster.css','snapshot-dialog.css'){Copy-Item -LiteralPath (Join-Path $PSScriptRoot $f) -Destination $stage}
& (Get-Command bun.exe -ErrorAction Stop).Source build (Join-Path $PSScriptRoot 'ui.jsx') --target=browser --outfile (Join-Path $stage 'ui.js')
if($LASTEXITCODE){throw 'Could not build real renderer'}
$entry=if($Layers){'verify-scroll-layers.cjs'}else{'verify-scroll-input.cjs'}
$out=Join-Path $stage 'result.log'
$err=Join-Path $stage 'error.log'
$p=Start-Process -FilePath (Join-Path $root 'node_modules\electron\dist\electron.exe') -ArgumentList ('"'+(Join-Path $PSScriptRoot $entry)+'"') -WorkingDirectory $root -WindowStyle Hidden -RedirectStandardOutput $out -RedirectStandardError $err -PassThru
$null=$p.Handle
if(!$p.WaitForExit(90000)){if(!$p.HasExited){$p.Kill($true);$null=$p.WaitForExit(5000)};throw "Timeout: $stage"}
$p.Refresh()
Get-Content -LiteralPath $out,$err -Encoding UTF8
"Evidence: $stage"
if($p.ExitCode -ne 0 -or !(Test-Path -LiteralPath (Join-Path $stage 'scroll-proof.json'))){throw "Failed: $stage"}
