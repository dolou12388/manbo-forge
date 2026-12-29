# Run from the original checkout only to freeze a named revision. Unique per-run paths, no real profiles or network.
[CmdletBinding()]
param([Parameter(Mandatory=$true)][ValidatePattern('^[0-9a-fA-F]{7,40}$')][string]$Commit,[ValidateSet('full','smoke')][string]$Mode='full',[switch]$Background,[switch]$WorktreeSmoke,[switch]$IdleProbe,[ValidateRange(1,5)][int]$SmokeCycles=1,[ValidatePattern('^[a-f0-9]{32}$')][string]$RunId)
$ErrorActionPreference='Stop'
$root=(Resolve-Path (Split-Path $PSScriptRoot)).Path
if(($WorktreeSmoke -or $IdleProbe -or $SmokeCycles -ne 1) -and $Mode -ne 'smoke'){throw 'Worktree overlay is smoke only'}
if(!$RunId){$RunId=[guid]::NewGuid().ToString('N')}
$archive='D:\Manbo-Test-Archive'
$run=Join-Path $archive ('soak-'+$RunId)
if($Background){
 if(Test-Path -LiteralPath $run){throw 'Run already exists'}
 # No startup file is shared across runs, and the wrapper host handle can outlive the caller.
 $ps=(Get-Process -Id $PID).Path
 $argsForPs='-NoLogo -NoProfile -NonInteractive -File "'+$PSCommandPath+'" -Commit '+$Commit+' -Mode '+$Mode+' -RunId '+$RunId; if($WorktreeSmoke){$argsForPs+=' -WorktreeSmoke'};if($IdleProbe){$argsForPs+=' -IdleProbe'};$argsForPs+=' -SmokeCycles '+$SmokeCycles
 $wrapper=Start-Process -FilePath $ps -ArgumentList $argsForPs -WindowStyle Hidden -WorkingDirectory $root -PassThru
 Write-Output "Worker PID $($wrapper.Id) | $Mode | $run"
 return
}
if(Test-Path -LiteralPath $run){throw 'Existing run refused'}
$null=New-Item -ItemType Directory -Path $run
$enc=New-Object System.Text.UTF8Encoding($false)
function WriteRecord($name,$content){$tmp=Join-Path $run ($name+'.tmp');[IO.File]::WriteAllText($tmp,($content|ConvertTo-Json -Depth 12),$enc);if(Test-Path (Join-Path $run $name)){[IO.File]::Replace($tmp,(Join-Path $run $name),$null)}else{[IO.File]::Move($tmp,(Join-Path $run $name))}}
function Log($message){[IO.File]::AppendAllText((Join-Path $run 'wrapper.log'),((Get-Date -Format o)+' '+$message+[Environment]::NewLine),$enc)}
$p=$null
try{
 if((Get-PSDrive D).Free -lt 5GB){throw 'Need at least 5GiB available for a bounded fixture'}
 $hash=(& git -C $root rev-parse --verify ($Commit+'^{commit}')).Trim()
 if($LASTEXITCODE -ne 0 -or $hash -notmatch '^[0-9a-f]{40}$'){throw 'Missing source commit'}
 $stage=Join-Path $run 'src';$zip=Join-Path $run 'source.zip';$temp=Join-Path $run 'temp'
 $null=New-Item -ItemType Directory -Path $stage,$temp
 & git -C $root archive --format=zip --output=$zip $hash
 if($LASTEXITCODE){throw 'Could not freeze source'}
 Add-Type -AssemblyName System.IO.Compression.FileSystem
 [IO.Compression.ZipFile]::ExtractToDirectory($zip,$stage)
 # Disposable existing test entry; production code, timers and runtime paths are unchanged.
 $driver=Join-Path $stage 'desktop\verify-storage-soak.cjs'
 if($WorktreeSmoke -or !(Test-Path -LiteralPath $driver)){if($Mode -eq 'full'){throw 'Full test requires the harness itself in the frozen commit'};$driver=Join-Path $PSScriptRoot 'verify-storage-soak.cjs'}
 $shim=Join-Path $stage 'desktop\verify-p69-context.cjs'
 Copy-Item -LiteralPath $driver -Destination $shim -Force
 $deps=(Resolve-Path (Join-Path $root 'node_modules')).Path
 $null=New-Item -ItemType Junction -Path (Join-Path $stage 'node_modules') -Target $deps
 $electron=(Resolve-Path (Join-Path $deps 'electron\dist\electron.exe')).Path
 $bun=(Get-Command bun.exe -ErrorAction SilentlyContinue).Source
 if(!$bun){$bun='D:\App\Bun\v1.4.2\bun.exe'}
 if(!(Test-Path -LiteralPath $bun)){throw 'Missing pinned local Bun'}
 $env:Path=(Split-Path $bun)+';'+$env:Path
 $env:TEMP=$temp;$env:TMP=$temp;$env:BUN_INSTALL_CACHE_DIR='D:\App\Bun\cache'
 foreach($k in 'MANBO_API_KEY','MANBO_IMAGE_API_KEY','ELECTRON_RUN_AS_NODE','MANBO_P4_OFFLINE_TEST','MANBO_OUTPUT','MANBO_TEST_REAL_IDLE'){Remove-Item -LiteralPath ("Env:"+$k) -ErrorAction SilentlyContinue}
 $env:MANBO_UI_TEST='1';$env:MANBO_P2_OFFLINE_TEST='1';$env:MANBO_P3_OFFLINE_TEST='1';$env:MANBO_V6_OFFLINE_TEST='1'
 $env:FORGE_SOAK_MODE=$Mode;$env:FORGE_SOAK_RUN=$run;$env:FORGE_SOAK_IDLE_PROBE=if($IdleProbe){'1'}else{'0'};$env:FORGE_SOAK_SMOKE_CYCLES=[string]$SmokeCycles
 $env:MANBO_P3_TEST_STORE=Join-Path $temp ('manbo-p3-test-'+[guid]::NewGuid().ToString('N'));$null=New-Item -ItemType Directory -Path $env:MANBO_P3_TEST_STORE
 WriteRecord 'run.json' @{commit=$hash;mode=$Mode;worktreeSmoke=[bool]$WorktreeSmoke;idleProbe=[bool]$IdleProbe;smokeCycles=$SmokeCycles;wrapperPid=$PID;stage=$stage;fixtureStore=$env:MANBO_P3_TEST_STORE;harnessHash=(Get-FileHash $driver).Hash;wrapperHash=(Get-FileHash $PSCommandPath).Hash;created=(Get-Date -Format o)}
 Log 'Building isolated exact git source plus development runner-only overlay'
 $bp=Start-Process -FilePath $bun -ArgumentList 'desktop/build.mjs' -WorkingDirectory $stage -WindowStyle Hidden -RedirectStandardOutput (Join-Path $run 'build.out') -RedirectStandardError (Join-Path $run 'build.err') -PassThru
 $null=$bp.Handle
 if(!$bp.WaitForExit(600000)){throw 'Isolated build did not settle'};$bp.Refresh();if($bp.ExitCode -ne 0){throw "Isolated build failed $($bp.ExitCode)"}
 $workerExe=[IO.Path]::GetFullPath((Join-Path $stage 'build\agent.exe'))
 $bench=@();$maxWorkerMiB=0;$maxConcurrent=0;$maxGap=0;$lastUtc=$null
 foreach($phase in 'p69-context','p69-context-reopen'){
  $env:MANBO_V6_TEST_PHASE=$phase
  $stdout=Join-Path $run ($phase+'.out');$stderr=Join-Path $run ($phase+'.err')
  $p=Start-Process -FilePath $electron -ArgumentList '--disable-background-networking --disable-component-update --host-resolver-rules="MAP * ~NOTFOUND, EXCLUDE localhost" build' -WorkingDirectory $stage -WindowStyle Hidden -RedirectStandardOutput $stdout -RedirectStandardError $stderr -PassThru
  $null=$p.Handle;Log "Launched $phase PID $($p.Id)"
  $elapsed=[Diagnostics.Stopwatch]::StartNew()
  $maxSec=if($phase -like '*reopen'){180}elseif($Mode -eq 'full'){15600}else{if($IdleProbe){600}else{300}}
  do{
   # Only examine image path to distinguish our own exact compiled worker; do not read command lines or environments.
   $workers=@(Get-Process -Name agent -ErrorAction SilentlyContinue | Where-Object {$_.Path -and [string]::Equals($_.Path,$workerExe,[StringComparison]::OrdinalIgnoreCase)} | ForEach-Object {@{pid=$_.Id;privateMiB=[Math]::Round($_.PrivateMemorySize64/1MB,1);workingMiB=[Math]::Round($_.WorkingSet64/1MB,1);cpuSeconds=[Math]::Round($_.TotalProcessorTime.TotalSeconds,2)}})
   $utc=[DateTime]::UtcNow;if($null -ne $lastUtc){$maxGap=[Math]::Max($maxGap,($utc-$lastUtc).TotalSeconds)};$lastUtc=$utc
   $sum=0;foreach($w in $workers){$sum+=$w.privateMiB}
   $maxWorkerMiB=[Math]::Max($maxWorkerMiB,$sum);$maxConcurrent=[Math]::Max($maxConcurrent,$workers.Count)
   [IO.File]::AppendAllText((Join-Path $run 'workers.ndjson'),((@{at=$utc.ToString('o');phase=$phase;workers=$workers}|ConvertTo-Json -Depth 4 -Compress)+[Environment]::NewLine),$enc)
   if($sum -gt 2000){[IO.File]::WriteAllText((Join-Path $run 'STOP'),'Isolated combined worker memory above 2 GiB')}
   if($elapsed.Elapsed.TotalSeconds -gt $maxSec){throw "Timed out $phase"}
  }while(!$p.WaitForExit(5000))
  $p.Refresh();$code=$p.ExitCode;$p=$null
  $mark=if($phase -like '*reopen'){'FORGE SOAK REOPEN OK'}else{'FORGE SOAK PRIMARY OK'}
  if($code -ne 0 -or !(Select-String -LiteralPath $stdout -SimpleMatch $mark -Quiet) -or (Select-String -LiteralPath $stderr -SimpleMatch 'OFFLINE FIXTURE ERROR' -Quiet)){throw "Failed $phase exit $code; see $stdout / $stderr."}
 }
 $measure=Get-Content -Raw -LiteralPath (Join-Path $run 'metrics.json') -Encoding utf8|ConvertFrom-Json
 if($maxWorkerMiB -le 0 -or $maxConcurrent -lt 1){throw 'Compiled worker OS sampler did not observe any runtime'}
 if($maxGap -gt 90){throw "OS sample stream discontinuous: $maxGap seconds"}
 WriteRecord 'result.json' @{status='passed';mode=$Mode;commit=$hash;completed=(Get-Date -Format o);actualWallMs=$measure.realElapsedMs;peakWorkersPrivateMiB=$maxWorkerMiB;maxConcurrentWorkers=$maxConcurrent;maxOsSampleGapSec=$maxGap;metrics='metrics.json';reopen='reopen.json'}
 Log "Completed $Mode; elapsed $($measure.realElapsedMs)ms evidence $run";Write-Output $run
}catch{
 $err=$_.Exception.Message;Log $err
 if($null -ne $p -and !$p.HasExited){
   [IO.File]::WriteAllText((Join-Path $run 'STOP'),'Stop this isolated fixture')
   if(!$p.WaitForExit(20000)){# The exact child we just started, not another installed app.
    $p.Kill();$null=$p.WaitForExit(10000)
   }
 }
 WriteRecord 'result.json' @{status='failed';mode=$Mode;commit=$hash;completed=(Get-Date -Format o);error=$err}
 throw
}
