$ErrorActionPreference='Stop'
$root=Split-Path $PSScriptRoot
$bin=Join-Path $root 'node_modules\electron\dist\electron.exe'
$base=[IO.Path]::GetFullPath($env:TEMP)
$dir=Join-Path $base ('forge-main-hit-'+[guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $dir|Out-Null
Get-ChildItem -LiteralPath $PSScriptRoot -Filter '*.css' -File|Copy-Item -Destination $dir
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'index.html') -Destination $dir
& bun.exe build (Join-Path $PSScriptRoot 'ui.jsx') --target=browser --minify --outfile (Join-Path $dir 'ui.js')
if($LASTEXITCODE){throw 'UI build failed'}
$oldRunAsNode=[Environment]::GetEnvironmentVariable('ELECTRON_RUN_AS_NODE','Process')
$oldFixture=[Environment]::GetEnvironmentVariable('MANBO_MAIN_HIT_FIXTURE','Process')
Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
try{
 $env:MANBO_MAIN_HIT_FIXTURE=$dir
 $p=Start-Process $bin -ArgumentList ('"'+(Join-Path $PSScriptRoot 'verify-main-hit-testing.cjs')+'"') -WorkingDirectory $root -WindowStyle Hidden -RedirectStandardOutput (Join-Path $dir 'out') -RedirectStandardError (Join-Path $dir 'err') -PassThru
 $null=$p.Handle
 if(!$p.WaitForExit(90000)){$p.Kill();throw "main hit-test fixture timed out: $dir"}
 $p.Refresh()
 Get-Content -LiteralPath (Join-Path $dir 'out'),(Join-Path $dir 'err') -Encoding UTF8
 if($p.ExitCode -ne 0){throw "main hit-test proof failed: $dir"}
 "Main hit-test evidence: $dir"
}finally{
 if($null -eq $oldRunAsNode){Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue}else{$env:ELECTRON_RUN_AS_NODE=$oldRunAsNode}
 if($null -eq $oldFixture){Remove-Item Env:MANBO_MAIN_HIT_FIXTURE -ErrorAction SilentlyContinue}else{$env:MANBO_MAIN_HIT_FIXTURE=$oldFixture}
}