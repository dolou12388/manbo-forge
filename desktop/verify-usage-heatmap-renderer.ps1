# Actual Electron renderer with isolated fake billing state.
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
$root=Split-Path $PSScriptRoot
if($env:TEMP -notmatch '^D:[\\/]'){throw 'Use dedicated D: TEMP/TMP'}
$dir=Join-Path $env:TEMP ('manbo-usage-ui-'+[guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $dir|Out-Null
$prev=$env:MANBO_USAGE_UI_FIXTURE
try{
 $env:MANBO_USAGE_UI_FIXTURE=$dir
 foreach($f in 'index.html','style.css','workspace.css','team-workspace.css','agent-roster.css'){Copy-Item -LiteralPath (Join-Path $PSScriptRoot $f) -Destination $dir}
 $bun=(Get-Command bun.exe -ErrorAction Stop).Source
 & $bun build (Join-Path $PSScriptRoot 'ui.jsx') --target=browser --outfile (Join-Path $dir 'ui.js')
 if($LASTEXITCODE){throw 'Usage UI build failed'}
 $stdout=Join-Path $dir 'usage.log';$stderr=Join-Path $dir 'usage.err'
 $p=Start-Process -FilePath (Join-Path $root 'node_modules\electron\dist\electron.exe') -ArgumentList ('"'+(Join-Path $PSScriptRoot 'verify-usage-heatmap-renderer.cjs')+'"') -WorkingDirectory $root -WindowStyle Hidden -RedirectStandardOutput $stdout -RedirectStandardError $stderr -PassThru
 $null=$p.Handle
 if(!$p.WaitForExit(90000)){$p.Kill();throw "Usage UI fixture timeout $dir"}
 $p.Refresh();Get-Content -LiteralPath $stdout,$stderr -Encoding UTF8
 if($p.ExitCode -ne 0 -or !(Select-String -LiteralPath $stdout -SimpleMatch 'USAGE HEATMAP RENDERER OK' -Quiet)){throw "Usage renderer fixture failed: $dir"}
 Write-Host "Synthetic screenshots and logs: $dir"
}finally{[Environment]::SetEnvironmentVariable('MANBO_USAGE_UI_FIXTURE',$prev,'Process')}
