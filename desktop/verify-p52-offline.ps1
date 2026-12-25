# Actual Electron/SDK, isolated synthetic schema5 fixture only.
param([switch]$Team,[switch]$Layout,[switch]$Auto,[switch]$Research,[switch]$Parallel,[switch]$Library,[switch]$Roster,[switch]$Peer,[switch]$Title)
$ErrorActionPreference='Stop'
$root=Split-Path -Parent $PSScriptRoot
$names=@('MANBO_TEST_NODE','MANBO_UI_TEST','MANBO_P2_OFFLINE_TEST','MANBO_P3_OFFLINE_TEST','MANBO_V6_OFFLINE_TEST','MANBO_P3_TEST_STORE','MANBO_V6_TEST_PHASE','MANBO_API_KEY','MANBO_IMAGE_API_KEY')
$previous=@{}
foreach($n in $names){$previous[$n]=[Environment]::GetEnvironmentVariable($n,'Process')}
Push-Location -LiteralPath $root
try{
 $bun=(Get-Command bun.exe -ErrorAction SilentlyContinue|Select-Object -First 1).Source
 if(!$bun){throw 'Install Bun 1.4.2 and add bun.exe to PATH'}
 $env:MANBO_TEST_NODE=(Get-Command node.exe).Source
 $electron=Join-Path $root 'node_modules\electron\dist\electron.exe'
 $env:MANBO_UI_TEST='1';$env:MANBO_P2_OFFLINE_TEST='1';$env:MANBO_P3_OFFLINE_TEST='1';$env:MANBO_V6_OFFLINE_TEST='1'
 Remove-Item Env:MANBO_API_KEY,Env:MANBO_IMAGE_API_KEY -ErrorAction SilentlyContinue
 $dir=Join-Path $env:TEMP ('manbo-p3-test-'+[Guid]::NewGuid().ToString('N'))
 New-Item -ItemType Directory -Path $dir|Out-Null;$env:MANBO_P3_TEST_STORE=$dir
 if(!$env:MANBO_P51_SKIP_BUILD){& $bun desktop/build.mjs;if($LASTEXITCODE -ne 0){throw 'P51 build failed'}}
 $phases=if($Title){@('p51-seed','p51-title','p51-title-reopen')}elseif($Peer){@('p51-seed','p51-peer','p51-peer-reopen')}elseif($Roster){@('p51-seed','p51-roster','p51-roster-reopen','p51-roster-policy')}elseif($Library){@('p51-seed','p51-library','p51-library-reopen')}elseif($Parallel){@('p51-seed','p51-runtime','p51-runtime-reopen','p51-undo-close')}elseif($Research){@('p51-seed','p51-research','p51-engines')}elseif($Auto){@('p51-seed','p51-auto')}elseif($Layout){@('p51-seed','p51-layout')}elseif($Team){@('p51-seed','p51-team','p51-team-restart')}else{@('p51-seed','p51-mcp','p51-mcp-restart')}
 foreach($phase in $phases){
  $env:MANBO_V6_TEST_PHASE=$phase;$stdout=Join-Path $dir ($phase+'.stdout.log');$stderr=Join-Path $dir ($phase+'.stderr.log')
  $p=Start-Process -FilePath $electron -ArgumentList 'build' -WorkingDirectory $root -RedirectStandardOutput $stdout -RedirectStandardError $stderr -WindowStyle Hidden -PassThru
  # Keep a process handle so Windows PowerShell 5.1 can read ExitCode after exit.
  $null=$p.Handle
  if(!$p.WaitForExit(300000)){$p.Kill();Get-Content -Encoding UTF8 -LiteralPath $stdout,$stderr;throw "P52 timeout $phase; logs $dir"}
  $p.Refresh();Get-Content -Encoding UTF8 -LiteralPath $stdout,$stderr
  $mark=switch($phase){'p51-title'{'P67 TITLE NATIVE OK'} 'p51-title-reopen'{'P67 TITLE REOPEN OK'} 'p51-peer'{'P58 PEER UI OK'} 'p51-peer-reopen'{'P58 PEER REOPEN OK'} 'p51-roster-policy'{'P58 ROSTER POLICY OK'} 'p51-roster'{'P58 ROSTER UI OK'} 'p51-roster-reopen'{'P58 ROSTER REOPEN OK'} 'p51-library'{'P57 LIBRARY OK'} 'p51-library-reopen'{'P57 LIBRARY REOPEN OK'} 'p51-runtime'{'P56 PARALLEL OK'} 'p51-runtime-reopen'{'P56 REOPEN OK'} 'p51-undo-close'{'P56 UNDO QUIT OK'} 'p51-engines'{'ENGINES RESTORED'} 'p51-research'{'RESEARCH UI OK'} 'p51-auto'{'P55 AUTO OK'} 'p51-layout'{'P54 LAYOUT OK'} 'p51-team'{'P53 TEAM OK'} 'p51-team-restart'{'P53 RESTART OK'} 'p51-seed'{'P51 SYNTHETIC'} 'p51-mcp'{'P52 BROKER OK'} 'p51-mcp-restart'{'P52 RESTART OK'}}
  if($p.ExitCode -ne 0 -or !(Select-String -LiteralPath $stdout -SimpleMatch $mark -Quiet)){throw "P52 failed $phase exit=$($p.ExitCode); logs $dir"}
  Start-Sleep -Milliseconds 400
 }
 Write-Host "Synthetic artifacts: $dir"
}finally{foreach($n in $previous.Keys){[Environment]::SetEnvironmentVariable($n,$previous[$n],'Process')};Pop-Location}

