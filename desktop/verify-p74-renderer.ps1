# Isolated, offline renderer acceptance. No real desktop profile or API credentials.
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
$root=Split-Path $PSScriptRoot
$base=(Get-Item -LiteralPath ([IO.Path]::GetTempPath())).FullName
$fixture=Join-Path $base ('manbo-background-ui-'+[guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $fixture | Out-Null
$previous=$env:MANBO_P74_UI_DIR
try{
 $env:MANBO_P74_UI_DIR=$fixture
 foreach($f in 'index.html','preload.cjs','style.css','workspace.css','team-workspace.css','agent-roster.css','snapshot-dialog.css'){Copy-Item -LiteralPath (Join-Path $PSScriptRoot $f) -Destination $fixture}
 & (Get-Command bun.exe -ErrorAction Stop).Source build (Join-Path $PSScriptRoot 'ui.jsx') --target=browser --outfile (Join-Path $fixture 'ui.js')
 if($LASTEXITCODE){throw 'Could not build production renderer'}
 $stdout=Join-Path $fixture 'ui.log';$stderr=Join-Path $fixture 'ui.err'
 $electron=Start-Process -FilePath (Join-Path $root 'node_modules\electron\dist\electron.exe') -ArgumentList ('"'+(Join-Path $PSScriptRoot 'verify-p74-renderer.cjs')+'"') -WorkingDirectory $root -WindowStyle Hidden -PassThru -RedirectStandardOutput $stdout -RedirectStandardError $stderr
 $null=$electron.Handle
 if(!$electron.WaitForExit(65000)){$electron.Kill();throw "Isolated P74 UI fixture timeout: $fixture"}
 $electron.Refresh();Get-Content -LiteralPath $stdout,$stderr -Encoding UTF8
 if($electron.ExitCode -ne 0 -or !(Select-String -LiteralPath $stdout -SimpleMatch 'P74 UI OK' -Quiet)){throw "P74 UI failed: $fixture"}
 "Synthetic screenshots and logs: $fixture"
} finally{[Environment]::SetEnvironmentVariable('MANBO_P74_UI_DIR',$previous,'Process')}
