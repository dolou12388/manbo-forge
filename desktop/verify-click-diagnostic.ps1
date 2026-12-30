# Reproducible isolated test. Never attach to a user's running application.
param([string]$TestBuild,[string]$FixtureRoot=$env:TEMP)
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
$root=Split-Path -Parent $PSScriptRoot
$rootPath=[IO.Path]::GetFullPath($FixtureRoot)
[void][IO.Directory]::CreateDirectory($rootPath)
$physical=Get-Item -LiteralPath $rootPath -Force
if(!$physical.PSIsContainer -or ($physical.Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'FixtureRoot must be a physical directory'}
$env:TEMP=$physical.FullName;$env:TMP=$env:TEMP
$env:MANBO_TEST_NODE=(Get-Command node.exe -ErrorAction Stop).Source
$env:MANBO_UI_TEST='1';$env:MANBO_P2_OFFLINE_TEST='1';$env:MANBO_P3_OFFLINE_TEST='1';$env:MANBO_V6_OFFLINE_TEST='1'
Remove-Item Env:MANBO_API_KEY,Env:MANBO_IMAGE_API_KEY,Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
if(!$TestBuild){
  $TestBuild=Join-Path $env:TEMP ('p74-build-'+[guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Path $TestBuild|Out-Null
  foreach($name in @('desktop','src','scripts','third_party')){Copy-Item -LiteralPath (Join-Path $root $name) -Destination $TestBuild -Recurse}
  Copy-Item -LiteralPath (Join-Path $root 'package.json'),(Join-Path $root 'tsconfig.json'),(Join-Path $root 'DOCUMENTATION.md') -Destination $TestBuild
  Get-ChildItem -LiteralPath $root -File -Filter 'RELEASE-*.md'|ForEach-Object {Copy-Item -LiteralPath $_.FullName -Destination $TestBuild}
  New-Item -ItemType Junction -Path (Join-Path $TestBuild 'node_modules') -Target (Join-Path $root 'node_modules')|Out-Null
  # Add the runtime fixture entry only to this disposable copy; no product
  # debug port or test flag can access an installed application.
  $main=Join-Path $TestBuild 'desktop\main.mjs'
  $source=[IO.File]::ReadAllText($main);$anchor='  // MANBO_DEV_ONLY_BEGIN test-runners'
  if($source.IndexOf($anchor) -lt 0 -or $source.IndexOf($anchor) -ne $source.LastIndexOf($anchor)){throw 'Ambiguous test boundary'}
  $line="  if(v6Testing&&process.env.MANBO_V6_TEST_PHASE==='click-diagnostic')return await require(path.join(__dirname,'..','desktop','verify-click-diagnostic.cjs'))({win,db,store,action,update,state,app})"
  [IO.File]::WriteAllText($main,$source.Replace($anchor,$anchor+[Environment]::NewLine+$line),[Text.UTF8Encoding]::new($false))
  Push-Location -LiteralPath $TestBuild
  try{& bun.exe desktop/build.mjs;if($LASTEXITCODE){throw 'Fixture build failed'}}finally{Pop-Location}
}
$TestBuild=(Resolve-Path -LiteralPath $TestBuild).Path
$buildItem=Get-Item -LiteralPath $TestBuild -Force
if(($buildItem.Attributes -band [IO.FileAttributes]::ReparsePoint) -or (Split-Path -Parent $TestBuild) -ine $env:TEMP -or (Split-Path -Leaf $TestBuild) -notmatch '^p74-build-[a-f0-9]{32}$' -or !(Test-Path -LiteralPath (Join-Path $TestBuild 'build\agent.exe'))){throw 'Only isolated test build allowed'}
$env:MANBO_V6_TEST_PHASE='click-diagnostic'
$dir=Join-Path $env:TEMP ('manbo-p3-test-'+[guid]::NewGuid().ToString('N'));[void][IO.Directory]::CreateDirectory($dir);$env:MANBO_P3_TEST_STORE=$dir
$stdout=Join-Path $dir 'click-diagnostic.out';$stderr=Join-Path $dir 'click-diagnostic.err'
$p=Start-Process -FilePath (Join-Path $root 'node_modules\electron\dist\electron.exe') -WorkingDirectory $TestBuild -ArgumentList @('--disable-background-networking','build') -RedirectStandardOutput $stdout -RedirectStandardError $stderr -WindowStyle Hidden -PassThru
$null=$p.Handle
if(!$p.WaitForExit(90000)){if(!$p.HasExited){$p.Kill($true);$null=$p.WaitForExit(5000)};throw "Diagnostic fixture timed out: $dir"}
$p.Refresh();Get-Content -LiteralPath $stdout,$stderr -Encoding UTF8
if($p.ExitCode -ne 0 -or !(Select-String -LiteralPath $stdout -SimpleMatch 'CLICK DIAGNOSTIC E2E PASS' -Quiet)){throw "Failed diagnostic fixture: $dir"}
"Evidence: $dir-evidence"
