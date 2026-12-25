# Real Windows NSIS old display name -> Manbo Forge upgrade, with same
# isolated GUID, executable, AppData and updater cache. No real app changes.
param([string]$FixtureRoot,[switch]$SkipBuild)
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[Text.Encoding]::UTF8
$project=Split-Path -Parent $PSScriptRoot
if(!$FixtureRoot){$FixtureRoot=Join-Path $project ('artifacts\manbo-brand-fixture-'+[Guid]::NewGuid().ToString('N').Substring(0,10))}
$FixtureRoot=[IO.Path]::GetFullPath($FixtureRoot)
if(!$FixtureRoot.StartsWith((Join-Path $project 'artifacts\manbo-brand-fixture-'),[StringComparison]::OrdinalIgnoreCase)){throw 'Isolated brand fixture root required'}
$id=(Split-Path -Leaf $FixtureRoot).Replace('manbo-brand-fixture-','')
if($id -notmatch '^[a-f0-9]{10}$'){throw 'Invalid fixture identity'}
$oldName="Manbo Agent Brand Fixture $id";$newName="Manbo Forge Brand Fixture $id";$prefix="Manbo-Brand-Fixture-$id";$appId="cloud.manbo.agent.brandfixture.$id"
$base=Join-Path $FixtureRoot 'manbo-installer-old';$next=Join-Path $FixtureRoot 'manbo-installer-forge'
$install=Join-Path $FixtureRoot 'installed';$exe=Join-Path $install "$oldName.exe";$history=Join-Path $FixtureRoot 'profile\sessions.dat'
$req=Join-Path $FixtureRoot 'request.json';$report=Join-Path $FixtureRoot 'report.json'
$cache=Join-Path $project 'artifacts\installer-cache'
$envBackup=@{};foreach($n in @('TEMP','TMP','MANBO_OUTPUT')){$envBackup[$n]=[Environment]::GetEnvironmentVariable($n,'Process')}
$bun=(Get-Command bun.exe -ErrorAction SilentlyContinue|Select-Object -First 1).Source
if(!$bun){throw 'Install Bun 1.4.2 and add bun.exe to PATH'}
Push-Location -LiteralPath $project
try{
 New-Item -ItemType Directory -Force -Path $FixtureRoot,$cache|Out-Null
 $env:TEMP=$cache;$env:TMP=$cache
 $oldPolicy=@{mode='brand-fixture';enabled=$false;appId=$appId;productName=$oldName;exeName=$oldName;artifactPrefix=$prefix;fixtureRoot=$FixtureRoot}
 $newPolicy=$oldPolicy.Clone();$newPolicy.productName=$newName
 $oldPolicyPath=Join-Path $FixtureRoot 'brand-old.json';$newPolicyPath=Join-Path $FixtureRoot 'brand-forge.json'
 if(!$SkipBuild){
   $oldPolicy|ConvertTo-Json|Set-Content -LiteralPath $oldPolicyPath -Encoding utf8NoBOM
   $newPolicy|ConvertTo-Json|Set-Content -LiteralPath $newPolicyPath -Encoding utf8NoBOM
   $env:MANBO_OUTPUT=$base
   & $bun desktop/installer-build.mjs --policy $oldPolicyPath --version 0.18.2
   if($LASTEXITCODE -ne 0){throw 'Old display fixture build failed'}
   $env:MANBO_OUTPUT=$next
   & $bun desktop/installer-build.mjs --policy $newPolicyPath --version 0.18.3
   if($LASTEXITCODE -ne 0){throw 'Forge display fixture build failed'}
 }
 $a=Join-Path $base "release\$prefix-Setup-0.18.2-x64.exe";$b=Join-Path $next "release\$prefix-Setup-0.18.3-x64.exe"
 $ma=Get-Content -Raw -LiteralPath (Join-Path $base 'installer-manifest.json')|ConvertFrom-Json
 $mb=Get-Content -Raw -LiteralPath (Join-Path $next 'installer-manifest.json')|ConvertFrom-Json
 if($ma.nsisGuid -ne $mb.nsisGuid -or $ma.appId -ne $mb.appId -or $ma.exeName -ne $mb.exeName -or $ma.updaterCacheDirName -ne $mb.updaterCacheDirName -or $ma.productName -ne $oldName -or $mb.productName -ne $newName){throw 'Fixture stable identity mismatch'}
 $guid=$ma.nsisGuid
 if(Test-Path -LiteralPath $install){throw 'Isolated install path must be fresh'}
 $reg="HKCU:\Software\$guid";$unreg="HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\$guid"
 $desktop=[Environment]::GetFolderPath('Desktop');$programs=[Environment]::GetFolderPath('Programs')
 $oldLinks=@((Join-Path $desktop "$oldName.lnk"),(Join-Path $programs "$oldName.lnk"))
 $newLinks=@((Join-Path $desktop "$newName.lnk"),(Join-Path $programs "$newName.lnk"))
 $realExe=$env:MANBO_VERIFY_EXISTING_EXE  # Optional independent integrity check; fixtures use distinct app identity.
 $realHash=if($realExe -and (Test-Path -LiteralPath $realExe)){(Get-FileHash -LiteralPath $realExe -Algorithm SHA256).Hash}else{$null}
 if((Test-Path -LiteralPath $reg) -or (Test-Path -LiteralPath $unreg) -or $oldLinks.Where({Test-Path -LiteralPath $_}).Count -or $newLinks.Where({Test-Path -LiteralPath $_}).Count){throw 'Fixture identity already installed or shortcuts exist'}
 function Set-Request($phase,$version){if(Test-Path -LiteralPath $report){Move-Item -LiteralPath $report -Destination (Join-Path $FixtureRoot ('report-'+[Guid]::NewGuid().ToString('N').Substring(0,8)+'.json'))};@{phase=$phase;version=$version}|ConvertTo-Json -Compress|Set-Content -LiteralPath $req -Encoding utf8NoBOM}
 function Wait-Report([string]$phase,[string]$version,[string]$product){
   $end=(Get-Date).AddSeconds(60)
   do{
     if(Test-Path -LiteralPath $report){
       $r=Get-Content -LiteralPath $report -Raw|ConvertFrom-Json
       if(!$r.ok){throw "Packaged fixture failed: $($r.error)"}
       if($r.phase -eq $phase -and $r.version -eq $version -and $r.productName -eq $product -and $r.windowTitle -eq $product -and $r.identity -eq $oldName -and $r.executable -eq "$oldName.exe" -and $r.historyPreserved -and $r.encrypted){return $r}
       throw 'Packaged fixture report does not match stable identity/display'
     }
     Start-Sleep -Milliseconds 300
   }while((Get-Date)-lt $end)
   throw 'Packaged fixture report timed out'
 }
 function Install-File($installer,$explicit){
   if($installer -notin @($a,$b)){throw 'Refusing non-fixture installer'}
   $args=@('/S');if($explicit){$args+="/D=$install"}
   $p=Start-Process -FilePath $installer -ArgumentList $args -WorkingDirectory $FixtureRoot -WindowStyle Hidden -PassThru
   $null=$p.Handle
   if(!$p.WaitForExit(180000)){throw 'Fixture installer timeout'}
   if($p.ExitCode -ne 0){throw "Fixture installer exit $($p.ExitCode)"}
   if(!(Test-Path -LiteralPath $exe)){throw 'Stable fixture executable missing'}
 }
 function Launch-Check($phase,$version,$product){
   $p=Start-Process -FilePath $exe -WorkingDirectory $install -WindowStyle Hidden -PassThru
   $null=$p.Handle
   $r=Wait-Report $phase $version $product
   if(!$p.WaitForExit(30000)){throw 'Packaged fixture did not quit'}
   return $r
 }
 function Check-Registry($product,$version){
   $v=Get-ItemProperty -LiteralPath $reg;$u=Get-ItemProperty -LiteralPath $unreg
   if([IO.Path]::GetFullPath($v.InstallLocation) -ne $install -or $v.ShortcutName -ne $product -or $u.DisplayVersion -ne $version -or !$u.DisplayName.StartsWith("$product $version")){throw "Registry branding/path mismatch: $($u.DisplayName)"}
   return [pscustomobject]@{guid=$guid;path=$v.InstallLocation;shortcut=$v.ShortcutName;display=$u.DisplayName;version=$u.DisplayVersion;icon=$u.DisplayIcon}
 }
 function Check-Links($links){
   $ws=New-Object -ComObject WScript.Shell;$shell=New-Object -ComObject Shell.Application
   $out=@()
   foreach($link in $links){
     if(!(Test-Path -LiteralPath $link)){throw "Missing fixture shortcut: $link"}
     $s=$ws.CreateShortcut($link)
     if([IO.Path]::GetFullPath($s.TargetPath) -ne $exe -or !$s.IconLocation.StartsWith($exe,[StringComparison]::OrdinalIgnoreCase)){throw "Invalid fixture shortcut target/icon"}
     $ns=$shell.NameSpace((Split-Path -Parent $link));$item=$ns.ParseName((Split-Path -Leaf $link));$aumid=$item.ExtendedProperty('System.AppUserModel.ID')
     if($aumid -and $aumid -ne $appId){throw "Shortcut AUMID changed"}
     $out+=[pscustomobject]@{name=(Split-Path -Leaf $link);target=$s.TargetPath;icon=$s.IconLocation;aumid=$aumid}
   }
   return $out
 }
 Set-Request 'seed' '0.18.2';Install-File $a $true
 $aRun=Launch-Check 'seed' '0.18.2' $oldName
 $oldReg=Check-Registry $oldName '0.18.2';$oldShortcutData=Check-Links $oldLinks
 if($newLinks.Where({Test-Path -LiteralPath $_}).Count){throw 'New fixture shortcuts created prematurely'}
 $cipher=(Get-FileHash -LiteralPath $history -Algorithm SHA256).Hash
 # No /D on the upgrade: NSIS MUST discover old InstallLocation by the
 # exact same GUID even though product display and shortcut names changed.
 Set-Request 'verify' '0.18.3';Install-File $b $false
 $bRun=Launch-Check 'verify' '0.18.3' $newName
 $newReg=Check-Registry $newName '0.18.3';$newShortcutData=Check-Links $newLinks
 if($oldLinks.Where({Test-Path -LiteralPath $_}).Count){throw 'Obsolete old fixture shortcut remained'}
 if((Get-FileHash -LiteralPath $history -Algorithm SHA256).Hash -ne $cipher){throw 'Encrypted fixture record changed during display rename'}
 $pe=& $bun desktop/verify-forge-pe.mjs --all --product $newName $exe
 if($LASTEXITCODE -ne 0){throw 'Installed executable Forge icon/meta check failed'}
 $installerIcon=& $bun desktop/verify-forge-pe.mjs $b
 if($LASTEXITCODE -ne 0){throw 'Forge installer icon check failed'}
 $uninstaller=Join-Path $install "Uninstall $oldName.exe"
 if(!(Test-Path -LiteralPath $uninstaller)){throw 'Stable fixture uninstall executable missing'}
 $uninstallerIcon=& $bun desktop/verify-forge-pe.mjs $uninstaller
 if($LASTEXITCODE -ne 0){throw 'Forge uninstaller icon check failed'}
 $p=Start-Process -FilePath $uninstaller -ArgumentList '/S' -WindowStyle Hidden -PassThru
 $null=$p.Handle
 if(!$p.WaitForExit(120000)){throw 'Fixture uninstall timed out'}
 $end=(Get-Date).AddSeconds(45)
 while(((Test-Path -LiteralPath $exe) -or (Test-Path -LiteralPath $reg) -or (Test-Path -LiteralPath $unreg) -or $oldLinks.Where({Test-Path -LiteralPath $_}).Count -or $newLinks.Where({Test-Path -LiteralPath $_}).Count) -and (Get-Date)-lt $end){Start-Sleep -Milliseconds 300}
 if((Test-Path -LiteralPath $exe) -or (Test-Path -LiteralPath $reg) -or (Test-Path -LiteralPath $unreg) -or $oldLinks.Where({Test-Path -LiteralPath $_}).Count -or $newLinks.Where({Test-Path -LiteralPath $_}).Count){throw 'Fixture uninstall did not clean independent installer identity'}
 if(!(Test-Path -LiteralPath $history) -or (Get-FileHash -LiteralPath $history -Algorithm SHA256).Hash -ne $cipher){throw 'Encrypted history not retained byte-for-byte after uninstall'}
 if($realHash -and (Get-FileHash -LiteralPath $realExe -Algorithm SHA256).Hash -ne $realHash){throw 'Production executable changed unexpectedly'}
 [pscustomobject]@{old=$aRun;new=$bRun;oldRegistry=$oldReg;newRegistry=$newReg;oldShortcuts=$oldShortcutData;newShortcuts=$newShortcutData;pe=(($pe -join "`n")|ConvertFrom-Json);installerIcon=(($installerIcon -join "`n")|ConvertFrom-Json);uninstallerIcon=(($uninstallerIcon -join "`n")|ConvertFrom-Json);historySHA256=$cipher;updaterCacheDirName=$mb.updaterCacheDirName;uninstalled=$true;realInstallationUnchanged=$true}|ConvertTo-Json -Depth 16|Set-Content -LiteralPath (Join-Path $FixtureRoot 'BRAND-Native-Evidence.json') -Encoding utf8NoBOM
 Write-Host "MANBO FORGE REAL NSIS BRAND MIGRATION PASS: $FixtureRoot"
}finally{
 foreach($n in $envBackup.Keys){[Environment]::SetEnvironmentVariable($n,$envBackup[$n],'Process')}
 Pop-Location
}
