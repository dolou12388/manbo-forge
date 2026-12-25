# Run after a normal desktop build (to reuse its audited document-worker.cjs).
# TempRoot should be outside the checkout. The fixture never opens the installed
# application's profile and never uses a model, Office/Acrobat, or the network.
param([string]$TempRoot=$env:TEMP,[string]$Bun='bun')
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
$repo=(Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$temp=(Resolve-Path -LiteralPath $TempRoot).Path
if($temp.Equals($repo,[StringComparison]::OrdinalIgnoreCase) -or $temp.StartsWith(($repo+[IO.Path]::DirectorySeparatorChar),[StringComparison]::OrdinalIgnoreCase)){throw 'Choose a temp root outside the checkout.'}
$dir=Join-Path $temp ('forge-artifact-app-'+[guid]::NewGuid().ToString('N'))
$null=New-Item -ItemType Directory -Path $dir
$oldTemp=$env:TEMP;$oldTmp=$env:TMP;$oldNode=$env:ELECTRON_RUN_AS_NODE
Push-Location -LiteralPath $repo
try {
  $env:TMP=$dir;$env:TEMP=$dir;$env:ELECTRON_RUN_AS_NODE=$null
  [IO.File]::WriteAllText((Join-Path $dir 'package.json'),'{"name":"forge-static-preview-fixture","version":"0.0.1","main":"fixture.cjs"}')
  & $Bun build desktop/artifact-preview-electron-fixture.mjs --target=node --external=electron --minify --format=cjs "--outfile=$dir\fixture.cjs"
  if($LASTEXITCODE){throw 'Fixture bundling failed.'}
  Copy-Item -LiteralPath 'build\document-worker.cjs' -Destination $dir
  $electron=(Resolve-Path -LiteralPath 'node_modules\electron\dist\electron.exe').Path
  $out=Join-Path $dir 'output.log';$err=Join-Path $dir 'error.log'
  $process=Start-Process -FilePath $electron -ArgumentList @(('"'+$dir+'"'),'--disable-gpu') -WorkingDirectory $dir -WindowStyle Hidden -PassThru -RedirectStandardOutput $out -RedirectStandardError $err
  $null=$process.Handle
  if(-not $process.WaitForExit(120000)){$process.Kill();throw 'Static preview fixture timed out.'}
  $process.Refresh()
  $stdout=Get-Content -LiteralPath $out -Encoding utf8 -Raw
  Write-Output $stdout
  if($process.ExitCode -ne 0 -or $stdout -notmatch 'P72 STATIC PREVIEW NATIVE OK'){
    Get-Content -LiteralPath $err -Encoding utf8
    throw "Static preview fixture failed (private diagnostic files: $dir)."
  }
} finally {
  Pop-Location
  $env:TEMP=$oldTemp;$env:TMP=$oldTmp;$env:ELECTRON_RUN_AS_NODE=$oldNode
}
