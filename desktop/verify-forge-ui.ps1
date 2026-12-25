$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
$root=Split-Path $PSScriptRoot
if(!(Test-Path -LiteralPath (Join-Path $PSScriptRoot 'forge-brand.jsx'))){throw 'Wrong project'}
# Windows test profile, renderer bundle and temporary Chromium files stay in the isolated TEMP fixture.
$dir=Join-Path ([IO.Path]::GetTempPath()) ('manbo-forge-ui-'+[guid]::NewGuid().ToString('N'))
New-Item -Path $dir -ItemType Directory -Force | Out-Null
$prior=$env:MANBO_FORGE_UI_FIXTURE;$oldTemp=$env:TEMP;$oldTmp=$env:TMP
try {
 $env:MANBO_FORGE_UI_FIXTURE=$dir;$env:TEMP=$dir;$env:TMP=$dir
 foreach($f in 'index.html','preload.cjs','style.css','workspace.css','team-workspace.css','agent-roster.css'){Copy-Item -LiteralPath (Join-Path $PSScriptRoot $f) -Destination $dir}
 foreach($f in 'forge-icon.svg','forge-icon.ico'){Copy-Item -LiteralPath (Join-Path $PSScriptRoot ('assets\'+$f)) -Destination $dir}
 $bun=(Get-Command bun.exe -ErrorAction SilentlyContinue|Select-Object -First 1).Source
 if(!$bun){throw 'Install Bun 1.4.2 and add bun.exe to PATH'}
 & $bun build (Join-Path $PSScriptRoot 'ui.jsx') --target=browser --minify --outfile (Join-Path $dir 'ui.js')
 if($LASTEXITCODE -ne 0){throw 'Renderer bundle failed'}
 $exe=Join-Path $root 'node_modules\electron\dist\electron.exe'
 $stdout=Join-Path $dir 'ui.log';$stderr=Join-Path $dir 'stderr.log'
 $p=Start-Process -FilePath $exe -ArgumentList ('"'+(Join-Path $PSScriptRoot 'verify-forge-ui.cjs')+'"') -WorkingDirectory $root -RedirectStandardOutput $stdout -RedirectStandardError $stderr -WindowStyle Hidden -PassThru
 $null=$p.Handle
 if(!$p.WaitForExit(60000)){throw "Fixture timeout; logs $dir"}
 $p.Refresh();Get-Content -Encoding UTF8 -LiteralPath $stdout,$stderr
 if($p.ExitCode -ne 0 -or !(Select-String -LiteralPath $stdout -SimpleMatch 'FORGE RENDERER OK' -Quiet)){throw "Fixture failed; $dir"}
 "Synthetic renderer screenshots: $dir"
}finally{
 [Environment]::SetEnvironmentVariable('MANBO_FORGE_UI_FIXTURE',$prior,'Process')
 [Environment]::SetEnvironmentVariable('TEMP',$oldTemp,'Process')
 [Environment]::SetEnvironmentVariable('TMP',$oldTmp,'Process')
}
