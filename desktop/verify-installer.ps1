# Isolated real NSIS install/update/rollback. No production app installation.
param([string]$FixtureRoot,[switch]$BuildOnly,[switch]$SkipBuild,[switch]$Resume,[switch]$Ed25519,[switch]$Migration)
$ErrorActionPreference='Stop'
if($Migration -and !$Ed25519){throw 'Migration requires the temporary Ed25519 source fixture'}
$project=Split-Path -Parent $PSScriptRoot
if(!$FixtureRoot){$FixtureRoot=Join-Path $project ('artifacts\manbo-installer-fixture-'+[Guid]::NewGuid().ToString('N').Substring(0,10))}
$FixtureRoot=[IO.Path]::GetFullPath($FixtureRoot)
if(!$FixtureRoot.StartsWith((Join-Path $project 'artifacts\manbo-installer-fixture-'),[StringComparison]::OrdinalIgnoreCase)){throw 'Isolated fixture directory required'}
$id=(Split-Path -Leaf $FixtureRoot).Replace('manbo-installer-fixture-','')
if($id -notmatch '^[a-f0-9]{10}$' -or $FixtureRoot -ne (Join-Path $project "artifacts\manbo-installer-fixture-$id")){throw 'Invalid fixture identity or location'}
if((Test-Path -LiteralPath $FixtureRoot) -and ((Get-Item -LiteralPath $FixtureRoot -Force).Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'Fixture root must not be a reparse point'}
$product="Manbo Agent Fixture $id";$prefix="Manbo-Agent-Fixture-$id"
$base=Join-Path $FixtureRoot 'manbo-installer-base';$next=Join-Path $FixtureRoot 'manbo-installer-next'
$install=Join-Path $FixtureRoot 'installed';$exe=Join-Path $install "$product.exe"
$policyPath=Join-Path $FixtureRoot 'policy.json';$request=Join-Path $FixtureRoot 'request.json';$report=Join-Path $FixtureRoot 'report.json'
$nextPolicyPath=Join-Path $FixtureRoot 'next-policy.json'
$downgrade=Join-Path $FixtureRoot 'manbo-installer-downgrade'
$cache=Join-Path $project 'artifacts\installer-cache'
$priorEnv=@{};foreach($n in @('TEMP','TMP','CSC_LINK','CSC_KEY_PASSWORD','WIN_CSC_LINK','WIN_CSC_KEY_PASSWORD','MANBO_OUTPUT','MANBO_FIXTURE_ROOT','MANBO_API_KEY','MANBO_IMAGE_API_KEY')){$priorEnv[$n]=[Environment]::GetEnvironmentVariable($n,'Process')}
$certThumb=$null;$server=$null;$pfx=$null;$priv=$null
$bun=(Get-Command bun.exe -ErrorAction SilentlyContinue|Select-Object -First 1).Source
if(!$bun){throw 'Install Bun 1.4.2 and add bun.exe to PATH'}
Push-Location -LiteralPath $project
try{
 New-Item -ItemType Directory -Force -Path $FixtureRoot,$cache | Out-Null
 $env:TEMP=$cache;$env:TMP=$cache;$env:MANBO_FIXTURE_ROOT=$FixtureRoot
 Remove-Item Env:MANBO_API_KEY,Env:MANBO_IMAGE_API_KEY -ErrorAction SilentlyContinue
 if(!$SkipBuild){
   if(Test-Path -LiteralPath $base){throw 'Fixture stage already exists; use a fresh fixture or -SkipBuild'}
   $listener=[Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback,0);$listener.Start();$port=([Net.IPEndPoint]$listener.LocalEndpoint).Port;$listener.Stop()
   $secretDir=Join-Path $FixtureRoot 'private-test-material'
   New-Item -ItemType Directory -Path $secretDir|Out-Null
   $pfx=Join-Path $secretDir 'fixture.pfx';$priv=Join-Path $secretDir 'ed25519.pem';$pub=Join-Path $FixtureRoot 'public.pem'
   $env:MANBO_FIXTURE_ROOT=$FixtureRoot
   & $bun -e 'import {generateKeyPairSync} from "node:crypto";import {writeFileSync} from "node:fs";import path from "node:path";let p=process.env.MANBO_FIXTURE_ROOT;let k=generateKeyPairSync("ed25519");writeFileSync(path.join(p,"private-test-material","ed25519.pem"),k.privateKey.export({type:"pkcs8",format:"pem"}));writeFileSync(path.join(p,"public.pem"),k.publicKey.export({type:"spki",format:"pem"}));'
   if($LASTEXITCODE -ne 0){throw 'Fixture Ed25519 generation failed'}
   $policy=@{mode='ed25519-fixture';enabled=$true;appId="cloud.manbo.agent.fixture.$id";productName=$product;exeName=$product;artifactPrefix=$prefix;fixtureRoot=$FixtureRoot;feed="http://127.0.0.1:$port/";publicKey=[IO.File]::ReadAllText($pub);redirectHosts=@()}
   function Set-DualFixturePolicy($target){
     # Temporary non-root certificate in CurrentUser My only. Remove the
     # exact fixture certificate and exported PFX, never install a root.
     $label="Manbo Isolated Update Fixture $id"
     $cert=New-SelfSignedCertificate -Type CodeSigningCert -Subject "CN=$label" -CertStoreLocation 'Cert:\CurrentUser\My' -KeyExportPolicy Exportable -KeyLength 2048 -HashAlgorithm SHA256 -NotAfter (Get-Date).AddDays(2)
     $script:certThumb=$cert.Thumbprint
     $pin=[BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash($cert.RawData)).Replace('-','')
     $password=[Guid]::NewGuid().ToString('N')+[Guid]::NewGuid().ToString('N')
     Export-PfxCertificate -Cert $cert -FilePath $pfx -Password (ConvertTo-SecureString $password -AsPlainText -Force)|Out-Null
     Export-Certificate -Cert $cert -FilePath (Join-Path $FixtureRoot 'fixture-public.cer')|Out-Null
     $env:CSC_LINK=$pfx;$env:CSC_KEY_PASSWORD=$password
     Remove-Item Env:WIN_CSC_LINK,Env:WIN_CSC_KEY_PASSWORD -ErrorAction SilentlyContinue
     $target.mode='fixture';$target.signerSha256=$pin;$target.publisher=$label
   }
   if($Ed25519){
     # A/B are genuinely unsigned Windows installers; only the disposable
     # Ed25519 fixture key signs their release manifests.
     Remove-Item Env:CSC_LINK,Env:CSC_KEY_PASSWORD,Env:WIN_CSC_LINK,Env:WIN_CSC_KEY_PASSWORD -ErrorAction SilentlyContinue
   }else{
     Set-DualFixturePolicy $policy
   }
   $policy|ConvertTo-Json -Depth 5|Set-Content -LiteralPath $policyPath -Encoding utf8NoBOM
   $env:MANBO_OUTPUT=$base
   & $bun desktop/installer-build.mjs --policy $policyPath --version 0.18.1 --sign-key $priv
   if($LASTEXITCODE -ne 0){throw 'Fixture base installer build failed'}
   $env:MANBO_OUTPUT=$next
   if($Migration){
     $nextPolicy=$policy.Clone()
     Set-DualFixturePolicy $nextPolicy
     $nextPolicy|ConvertTo-Json -Depth 5|Set-Content -LiteralPath $nextPolicyPath -Encoding utf8NoBOM
     & $bun desktop/installer-build.mjs --policy $nextPolicyPath --version 0.18.2 --sign-key $priv
   }else{
     & $bun desktop/installer-build.mjs --policy $policyPath --version 0.18.2 --sign-key $priv --prior (Join-Path $base 'release')
   }
   if($LASTEXITCODE -ne 0){throw 'Fixture next installer build failed'}
   if($Migration){
     & $bun desktop/verify-installer-migration.mjs $FixtureRoot
     if($LASTEXITCODE -ne 0){throw 'Temporary-mode replay fixture generation failed'}
   }
 }
 $policy=Get-Content -LiteralPath $policyPath -Raw -Encoding UTF8|ConvertFrom-Json
 $expectedMode=if($Ed25519){'ed25519-fixture'}else{'fixture'}
 if($policy.mode -ne $expectedMode -or $policy.fixtureRoot -ne $FixtureRoot -or $policy.appId -ne "cloud.manbo.agent.fixture.$id"){throw 'Fixture mode/identity mismatch'}
 $port=([uri]$policy.feed).Port
 $a=Join-Path $base ("release\$prefix-Setup-0.18.1-x64.exe");$b=Join-Path $next ("release\$prefix-Setup-0.18.2-x64.exe")
 if(!(Test-Path -LiteralPath $a)||!(Test-Path -LiteralPath $b)){throw 'Fixture installer files missing'}
 if($Ed25519){
   $authenticode=@()
   foreach($file in @($a,$b)){
     $signature=Get-AuthenticodeSignature -LiteralPath $file
     if($Migration -and $file -eq $b){
       $target=Get-Content -LiteralPath $nextPolicyPath -Raw -Encoding UTF8|ConvertFrom-Json
       if($signature.Status -eq 'NotSigned' -or !$signature.SignerCertificate -or $target.mode -ne 'fixture' -or $target.appId -ne $policy.appId -or $target.publicKey -ne $policy.publicKey -or $target.feed -ne $policy.feed){throw 'Migration signature/identity mismatch'}
       $actualPin=[BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash($signature.SignerCertificate.RawData)).Replace('-','')
       if($actualPin -ne $target.signerSha256){throw 'Migration code-signing pin mismatch'}
     }elseif($signature.Status -ne 'NotSigned'){throw "Expected unsigned Ed25519 fixture installer; got $($signature.Status)"}
     $authenticode+=@{file=(Split-Path -Leaf $file);status=[string]$signature.Status;sha256=(Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash.ToLowerInvariant()}
   }
   $proof=if($Migration){'migration-signature-proof.json'}else{'unsigned-proof.json'}
   $authenticode|ConvertTo-Json -Depth 4|Set-Content -LiteralPath (Join-Path $FixtureRoot $proof) -Encoding utf8NoBOM
 }
 if($BuildOnly){Write-Host "Built $expectedMode installers: $FixtureRoot";return}
 if((Test-Path -LiteralPath $install) -and !$Resume){throw 'Fixture install target must not already exist'}
 if($Resume -and (!(Test-Path -LiteralPath (Join-Path $FixtureRoot 'history.json'))||!(Test-Path -LiteralPath (Join-Path $FixtureRoot 'profile\sessions.dat')))){throw 'Resume requires the isolated fixture synthetic history'}
 $realExe=$env:MANBO_VERIFY_EXISTING_EXE  # Optional independent integrity check; fixtures use distinct app identity.
 $realHash=if($realExe -and (Test-Path -LiteralPath $realExe)){(Get-FileHash -LiteralPath $realExe -Algorithm SHA256).Hash}else{$null}
 $server=Start-Process -FilePath (Get-Command node.exe).Source -ArgumentList @('"' +(Join-Path $project 'desktop\installer-fixture-server.cjs')+'"','"'+$FixtureRoot+'"',"$port") -WorkingDirectory $FixtureRoot -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $FixtureRoot 'server.stdout.log') -RedirectStandardError (Join-Path $FixtureRoot 'server.stderr.log')
 function Set-Server([string]$mode,[switch]$Old){$stage=if($mode -eq 'replayTemporary'){$downgrade}elseif($Old){$base}else{$next};@{release=(Join-Path $stage 'release');mode=$mode}|ConvertTo-Json -Compress|Set-Content -LiteralPath (Join-Path $FixtureRoot 'server.json') -Encoding utf8NoBOM}
 function Set-Request([string]$phase,[string]$version,[string]$nextVersion='', [bool]$expectDifferential=$false){
   if(Test-Path -LiteralPath $report){Move-Item -LiteralPath $report -Destination (Join-Path $FixtureRoot ("report-"+[Guid]::NewGuid().ToString('N').Substring(0,8)+'.json'))}
   @{phase=$phase;version=$version;nextVersion=$nextVersion;expectDifferential=$expectDifferential;expectMigration=[bool]$Migration}|ConvertTo-Json -Compress|Set-Content -LiteralPath $request -Encoding utf8NoBOM
 }
 function Wait-Report([string]$phase,[string]$version,[int]$seconds=180){
   $end=(Get-Date).AddSeconds($seconds)
   do{
     if(Test-Path -LiteralPath $report){$r=Get-Content -LiteralPath $report -Raw -Encoding UTF8|ConvertFrom-Json
       if(!$r.ok){throw "Fixture failed: $($r.phase) $($r.error)"}
       $reportMode=if($Migration -and $version -eq '0.18.2'){'fixture'}else{$expectedMode}
       if($r.marker -ne 'MANBO_INSTALLER_FIXTURE_REPORT' -or $r.mode -ne $reportMode -or $r.identity -ne $product -or $r.executable -ne "$product.exe" -or $r.store -ne (Join-Path $FixtureRoot 'profile')){throw 'Unexpected packaged fixture identity'}
       if($r.phase -eq $phase -and $r.version -eq $version){Write-Host "Confirmed $phase $version";return $r}
     }
     Start-Sleep -Milliseconds 400
   }while((Get-Date)-lt $end)
   throw "Fixture report timed out $phase $version"
 }
 function Start-App{
   if(!(Test-Path -LiteralPath $exe)){throw 'Installed fixture executable missing'}
   $p=Start-Process -FilePath $exe -WorkingDirectory $install -WindowStyle Hidden -PassThru
   $null=$p.Handle
   return $p
 }
 function Wait-AppExit($process){
   if(!$process.WaitForExit(30000)){throw 'Fixture app did not exit'}
   $process.Refresh()
   if($process.ExitCode -ne 0){throw "Fixture app exited $($process.ExitCode)"}
 }
 function Install-File([string]$file){
   if($file -notin @($a,$b)){throw 'Refusing non-fixture installer'}
   $p=Start-Process -FilePath $file -ArgumentList @('/S',"/D=$install") -WorkingDirectory $FixtureRoot -WindowStyle Hidden -PassThru
   $null=$p.Handle
   if(!$p.WaitForExit(180000)){throw 'Installer did not exit'}
   if($p.ExitCode -ne 0){throw "Installer exit $($p.ExitCode)"}
   if(!(Test-Path -LiteralPath $exe)){throw 'Expected fixture install path missing'}
 }
 Set-Server 'normal'
 if($Resume){
   Set-Request 'verify' '0.18.1';Install-File $a;$p=Start-App;Wait-Report 'verify' '0.18.1'|Out-Null;Wait-AppExit $p
   # Logical history verified by the actual packaged app. A previous genuine
   # successful upgrade may have flushed the same data with fresh ciphertext.
   $historyPath=Join-Path $FixtureRoot 'history.json'
   $baseline=Get-Content -LiteralPath $historyPath -Raw -Encoding UTF8|ConvertFrom-Json
   $baseline.cipherSHA256=(Get-FileHash -LiteralPath (Join-Path $FixtureRoot 'profile\sessions.dat') -Algorithm SHA256).Hash.ToLowerInvariant()
   $baseline|ConvertTo-Json -Depth 40 -Compress|Set-Content -LiteralPath $historyPath -Encoding utf8NoBOM
 }
 else{Set-Request 'seed' '0.18.1';Install-File $a;$p=Start-App;Wait-Report 'seed' '0.18.1'|Out-Null;Wait-AppExit $p}
 if($Migration){
   Set-Server 'currentA' -Old;Set-Request 'bootstrapCurrent' '0.18.1'
   $p=Start-App;Wait-Report 'bootstrapCurrent' '0.18.1'|Out-Null;Wait-AppExit $p
 }
 $cached=Join-Path $FixtureRoot ("cache\manbo-agent-fixture-$id-updater\installer.exe")
 if(!(Test-Path -LiteralPath $cached)){throw 'Standard fixture NSIS cached prior installer missing'}
 if((Get-FileHash -LiteralPath $cached -Algorithm SHA256).Hash -ne (Get-FileHash -LiteralPath $a -Algorithm SHA256).Hash){throw 'Cached base installer mismatch'}
 Set-Server 'badManifest';Set-Request 'badManifest' '0.18.1';$p=Start-App;Wait-Report 'badManifest' '0.18.1'|Out-Null;Wait-AppExit $p
 # Preserve a previous valid fixture download rather than let the updater
 # satisfy this deliberate bad-server test from a valid signed pending cache.
 $pending=Join-Path $FixtureRoot ("cache\manbo-agent-fixture-$id-updater\pending")
 function Clear-Pending{
 if(Test-Path -LiteralPath $pending){
   $item=Get-Item -LiteralPath $pending -Force
   if($item.FullName -ne $pending -or !$item.FullName.StartsWith($FixtureRoot+'\',[StringComparison]::OrdinalIgnoreCase) -or $item.Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Unsafe fixture pending cache'}
   $preservedCache=Join-Path $FixtureRoot ('preserved-pending-'+[Guid]::NewGuid().ToString('N').Substring(0,8))
   Move-Item -LiteralPath $item.FullName -Destination $preservedCache
 }
 }
 Clear-Pending
 Set-Server 'badInstaller';Set-Request 'badInstaller' '0.18.1';$p=Start-App;Wait-Report 'badInstaller' '0.18.1'|Out-Null;Wait-AppExit $p
 if($Ed25519){
   Clear-Pending
   Set-Server 'normal';Set-Request 'replacedInstaller' '0.18.1' '0.18.2'
   $p=Start-App;Wait-Report 'replacedInstaller' '0.18.1'|Out-Null
   Wait-AppExit $p
   Clear-Pending
   Set-Request 'decline' '0.18.1' '0.18.2'
   $p=Start-App;Wait-Report 'decline' '0.18.1'|Out-Null
   Wait-AppExit $p
   # Force the actual upgrade to fetch new, measurable bytes.
   Clear-Pending
 }
 Set-Server 'normal';Set-Request 'upgrade' '0.18.1' '0.18.2' (-not $Ed25519)
 $p=Start-App;Wait-Report 'verify' '0.18.2' 360|Out-Null
 Wait-AppExit $p
 # Wait for automatically restarted, independently identified fixture only.
 $deadline=(Get-Date).AddSeconds(35)
 do{$running=Get-Process -Name $product -ErrorAction SilentlyContinue;if($running){Start-Sleep -Milliseconds 350}}while($running -and (Get-Date)-lt $deadline)
 if($running){throw 'Fixture still running; refuse downgrade'}
 $info=Get-Content -LiteralPath (Join-Path $FixtureRoot 'upgrade-proof.json') -Raw -Encoding UTF8|ConvertFrom-Json
 if($Ed25519){
   if($info.metrics.rangeRequests -ne 0 -or $info.metrics.rangeBytes -ne 0 -or $info.metrics.fullRequests -lt 1 -or $info.metrics.fullBytes -lt (Get-Item -LiteralPath $b).Length){throw 'Actual full installer download not proven'}
   # Verified logical history was identical in the actual B package. A
   # successful update may have flushed fresh ciphertext for that history.
   $historyPath=Join-Path $FixtureRoot 'history.json'
   $baseline=Get-Content -LiteralPath $historyPath -Raw -Encoding UTF8|ConvertFrom-Json
   $baseline.cipherSHA256=(Get-FileHash -LiteralPath (Join-Path $FixtureRoot 'profile\sessions.dat') -Algorithm SHA256).Hash.ToLowerInvariant()
   $baseline|ConvertTo-Json -Depth 40 -Compress|Set-Content -LiteralPath $historyPath -Encoding utf8NoBOM
   if($Migration){
     Set-Server 'currentB';Set-Request 'currentAfterMigration' '0.18.2'
     $p=Start-App;Wait-Report 'currentAfterMigration' '0.18.2'|Out-Null;Wait-AppExit $p
     $currentChecks=@(Get-Content -LiteralPath (Join-Path $FixtureRoot 'request-log.ndjson') -Encoding UTF8 | ForEach-Object {$_|ConvertFrom-Json} | Where-Object {$_.mode -in @('currentA','currentB')})
     if(@($currentChecks|Where-Object {$_.mode -eq 'currentA' -and $_.name -eq 'latest.yml'}).Count -lt 1 -or @($currentChecks|Where-Object {$_.mode -eq 'currentB' -and $_.name -eq 'latest.yml'}).Count -lt 1 -or @($currentChecks|Where-Object {$_.name -ne 'latest.yml'}).Count){throw 'Current release bootstrap must check manifests without downloading installers'}
   }
   $replayPhase=if($Migration){'replayTemporary'}else{'replayOld'}
   Set-Server $replayPhase -Old;Set-Request $replayPhase '0.18.2'
   $p=Start-App;Wait-Report $replayPhase '0.18.2'|Out-Null
   Wait-AppExit $p
   $replayed=@(Get-Content -LiteralPath (Join-Path $FixtureRoot 'request-log.ndjson') -Encoding UTF8 | ForEach-Object {$_|ConvertFrom-Json} | Where-Object {$_.mode -eq $replayPhase})
   if(!$replayed.Count -or @($replayed|Where-Object {$_.name -ne 'latest.yml'}).Count){throw 'Rejected signed release was not served, or requested an installer'}
 }elseif($info.metrics.rangeRequests -lt 1 -or $info.metrics.fullRequests -ne 0){throw 'Actual differential range not proven'}
 # Recovery check is useful for same-mode updates. Do not intentionally
 # reinstall the weaker old package during one-way migration acceptance.
 if(!$Migration){Set-Request 'verify' '0.18.1';Install-File $a;$p=Start-App;Wait-Report 'verify' '0.18.1'|Out-Null;Wait-AppExit $p}
 $uninstaller=Join-Path $install "Uninstall $product.exe"
 if(!(Test-Path -LiteralPath $uninstaller)){throw 'Fixture uninstall executable absent'}
 $p=Start-Process -FilePath $uninstaller -ArgumentList '/S' -WindowStyle Hidden -PassThru
 $null=$p.Handle
 if(!$p.WaitForExit(120000)){throw 'Fixture uninstaller timeout'}
 $until=(Get-Date).AddSeconds(45)
 while((Test-Path -LiteralPath $exe) -and (Get-Date)-lt $until){Start-Sleep -Milliseconds 350}
 if(Test-Path -LiteralPath $exe){throw 'Fixture executable remains after uninstall'}
 if(!(Test-Path -LiteralPath (Join-Path $FixtureRoot 'profile\sessions.dat'))){throw 'Uninstall unexpectedly removed fixture history'}
 if($realHash -and (Get-FileHash -LiteralPath $realExe -Algorithm SHA256).Hash -ne $realHash){throw 'Real installation changed unexpectedly'}
 Write-Host "MANBO REAL NSIS FIXTURE PASS ($expectedMode): $FixtureRoot"
}finally{
 if($server -and !$server.HasExited){$server.Kill()}
 if($certThumb){
   $certPath="Cert:\CurrentUser\My\$certThumb"
   if(Test-Path -LiteralPath $certPath){$check=Get-Item -LiteralPath $certPath;if($check.Subject -eq "CN=Manbo Isolated Update Fixture $id"){Remove-Item -LiteralPath $certPath -Force}}
 }
 foreach($file in @($pfx,$priv)){
   if($file -and (Test-Path -LiteralPath $file) -and ([IO.Path]::GetFullPath($file)).StartsWith((Join-Path $FixtureRoot 'private-test-material\'),[StringComparison]::OrdinalIgnoreCase)){Remove-Item -LiteralPath $file -Force}
 }
 foreach($n in $priorEnv.Keys){[Environment]::SetEnvironmentVariable($n,$priorEnv[$n],'Process')}
 Pop-Location
}
