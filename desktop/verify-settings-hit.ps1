# Uses an existing built renderer; no build, real account, foreground window
# activation, external network request, or change to an installed application.
param(
 [Parameter(Mandatory)][string]$TestBuild,
 [string]$Electron,
 [ValidateSet('1','1.5')][string]$Scale='1',
 [string]$ScratchRoot=[IO.Path]::GetTempPath(),
 [switch]$SourceStyles,
 [switch]$Baseline
)
$ErrorActionPreference='Stop'
$root=Split-Path $PSScriptRoot
if(-not $Electron){$Electron=Join-Path $root 'node_modules\electron\dist\electron.exe'}
$bin=(Get-Item -LiteralPath $Electron).FullName
$build=(Get-Item -LiteralPath $TestBuild).FullName
$base=(Get-Item -LiteralPath $ScratchRoot).FullName
if($Baseline -and $SourceStyles){throw 'Use an unmodified build to reproduce the baseline'}
$free={([double](Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory)/1MB}
$available=& $free
if($available -lt 3){throw ("Less than 3 GiB available ({0:n2}); run serially later" -f $available)}
$dir=Join-Path $base ('forge-settings-hit-'+[guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $dir|Out-Null
foreach($n in 'index.html','ui.js'){Copy-Item -LiteralPath (Join-Path $build $n) -Destination $dir}
$styles=if($SourceStyles){$PSScriptRoot}else{$build}
Get-ChildItem -LiteralPath $styles -Filter '*.css' -File|Copy-Item -Destination $dir
# Environment changes are confined to this invocation, and restored afterwards.
$keys='TMP','TEMP','MANBO_SETTINGS_HIT_FIXTURE','MANBO_SETTINGS_HIT_BASELINE','MANBO_SETTINGS_HIT_SCALE','ELECTRON_RUN_AS_NODE'
$prev=@{};foreach($k in $keys){$prev[$k]=[Environment]::GetEnvironmentVariable($k,'Process')}
$p=$null
try{
 $env:TEMP=$base;$env:TMP=$base;$env:MANBO_SETTINGS_HIT_FIXTURE=$dir
 $env:MANBO_SETTINGS_HIT_BASELINE=if($Baseline){'1'}else{'0'}
 $env:MANBO_SETTINGS_HIT_SCALE=$Scale
 Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
 $p=Start-Process -FilePath $bin -ArgumentList ('"'+(Join-Path $PSScriptRoot 'verify-settings-hit.cjs')+'"') -WorkingDirectory $root -WindowStyle Hidden -RedirectStandardOutput (Join-Path $dir 'stdout') -RedirectStandardError (Join-Path $dir 'stderr') -PassThru
 $null=$p.Handle
 $timer=[Diagnostics.Stopwatch]::StartNew()
 $min=$available
 while(-not $p.WaitForExit(1400)){
   $avail=& $free;$min=[Math]::Min($min,$avail)
   if($avail -lt 1.5 -or $timer.Elapsed.TotalSeconds -gt 90){throw ("Stopped isolated hit-test fixture: available={0:n2} GiB; elapsed={1:n1}s" -f $avail,$timer.Elapsed.TotalSeconds)}
 }
 $p.Refresh();Get-Content -LiteralPath (Join-Path $dir 'stderr') -Encoding UTF8
 if($p.ExitCode -ne 0 -or -not (Test-Path -LiteralPath (Join-Path $dir 'evidence.json'))){throw "Hit-test failed; evidence: $dir"}
 "PASS settings native hit test, scale=$Scale baseline=$Baseline minAvailableGiB=$([math]::Round($min,2)): $dir"
}finally{
 if($null -ne $p -and -not $p.HasExited){$p.Kill()}
 foreach($k in $keys){[Environment]::SetEnvironmentVariable($k,$prev[$k],'Process')}
}
