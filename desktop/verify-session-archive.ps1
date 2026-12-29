param([string]$OutputRoot,[switch]$CrashOnly,[switch]$BenchOnly)
$ErrorActionPreference='Stop'
$root=Split-Path $PSScriptRoot
if(!$OutputRoot){$OutputRoot=$env:TEMP}
$all=@()
$kinds=if($CrashOnly){@('crash')}elseif($BenchOnly){@('old','new')}else{@('old','new','crash')}
foreach($kind in $kinds){
 $run=Join-Path $OutputRoot ('forge-archive-'+[guid]::NewGuid().ToString('N'))
 New-Item -ItemType Directory -Path $run|Out-Null
 $env:FORGE_PAGE_FIXTURE=$run
 $phases=if($kind -eq 'crash'){@('seed-legacy','crash-before','read-old','crash-after','read-after','crash-before-existing','read-after')}else{@("bench-$kind")}
 foreach($phase in $phases){
  $p=Start-Process -FilePath "$root\node_modules\electron\dist\electron.exe" -ArgumentList @('"'+(Join-Path $PSScriptRoot 'verify-session-archive.cjs')+'"',$phase) -WorkingDirectory $root -WindowStyle Hidden -RedirectStandardOutput "$run\$phase.stdout" -RedirectStandardError "$run\$phase.stderr" -PassThru
  $null=$p.Handle
  if(!$p.WaitForExit(240000)){throw "Timeout $run $phase"}
  $p.Refresh()
  $failed=if($phase.StartsWith('crash-')){$p.ExitCode -eq 0 -or !(Test-Path "$run\$phase-boundary.json")}else{$p.ExitCode -ne 0}
  if($failed){Get-Content "$run\$phase.stderr" -Encoding utf8;throw "Failed $phase ($($p.ExitCode)): $run"}
  Write-Output "$phase OK: $run"
 }
 if($kind -eq 'crash'){
  $copy=Join-Path $run ('forge-offline-copy-'+[guid]::NewGuid().ToString('N'));New-Item -ItemType Directory $copy|Out-Null
  foreach($name in 'sessions.dat','sessions.dat.parts'){Copy-Item -LiteralPath (Join-Path $run $name) -Destination $copy -Recurse}
  Copy-Item -LiteralPath (Join-Path $run 'profile\Local State') -Destination $copy
  $out=Join-Path $run 'downgrade-export.dat'
  foreach($mode in 'export','refuse-overwrite','read-export'){
   $arg=if($mode -eq 'read-export'){'"'+(Join-Path $PSScriptRoot 'verify-session-archive.cjs')+'" read-export'}else{'"'+(Join-Path $root 'scripts\export-session-copy.cjs')+'" --profile-copy "'+$copy+'" --out "'+$out+'"'}
   $before=if(Test-Path $out){(Get-FileHash $out).Hash}else{''}
   $p=Start-Process -FilePath "$root\node_modules\electron\dist\electron.exe" -ArgumentList $arg -WindowStyle Hidden -WorkingDirectory $root -RedirectStandardOutput "$run\$mode.stdout" -RedirectStandardError "$run\$mode.stderr" -PassThru
   $null=$p.Handle;if(!$p.WaitForExit(120000)){throw "Timeout $mode"};$p.Refresh()
   $expected=if($mode -eq 'refuse-overwrite'){1}else{0};if($p.ExitCode -ne $expected){Get-Content "$run\$mode.stderr";throw "$mode failed: $run"}
   if($before -and (Get-FileHash $out).Hash -ne $before){throw 'Export changed during read-only check'}
   Write-Output "$mode OK: $run"
  }
 }
 $all+=$run
}
Remove-Item Env:FORGE_PAGE_FIXTURE
