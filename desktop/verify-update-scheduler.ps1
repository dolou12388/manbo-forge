$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
$root=Split-Path $PSScriptRoot
if($env:TEMP -notmatch '^D:[\\/]'){throw 'Use dedicated D: TEMP/TMP'}
$dir=Join-Path $env:TEMP ('manbo-update-timer-'+[guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $dir|Out-Null
$prev=$env:MANBO_UPDATE_TIMER_FIXTURE
try{
 $env:MANBO_UPDATE_TIMER_FIXTURE=$dir
 $stdout=Join-Path $dir 'timer.log';$stderr=Join-Path $dir 'timer.err'
 $p=Start-Process -FilePath (Join-Path $root 'node_modules\electron\dist\electron.exe') -ArgumentList ('"'+(Join-Path $PSScriptRoot 'verify-update-scheduler.cjs')+'"') -WorkingDirectory $root -WindowStyle Hidden -RedirectStandardOutput $stdout -RedirectStandardError $stderr -PassThru
 $null=$p.Handle
 if(!$p.WaitForExit(25000)){$p.Kill();throw "Updater timer fixture timeout $dir"}
 $p.Refresh();Get-Content -LiteralPath $stdout,$stderr -Encoding UTF8
 if($p.ExitCode -ne 0 -or !(Select-String -LiteralPath $stdout -SimpleMatch 'UPDATE TIMER ELECTRON OK' -Quiet)){throw "Updater timer fixture failed: $dir"}
 Write-Host "Synthetic updater timer evidence: $dir"
}finally{[Environment]::SetEnvironmentVariable('MANBO_UPDATE_TIMER_FIXTURE',$prev,'Process')}
