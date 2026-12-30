# Renderer layout/concurrency fixture, not real model recognition or vault persistence.
param([switch]$TeamQuick)
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
$root=Split-Path $PSScriptRoot
$dir=Join-Path $env:TEMP ('manbo-image-ui-'+[guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $dir | Out-Null
$prev=$env:MANBO_IMAGE_UI_FIXTURE
$priorMode=$env:MANBO_DROP_FIXTURE_MODE
$env:MANBO_DROP_FIXTURE_MODE=if($TeamQuick){'team-quick'}else{$null}
$marker=if($TeamQuick){'TEAM QUICK COMPOSER ACCEPTANCE OK'}else{'P681 UI RENDERER OK'}
try{
 $env:MANBO_IMAGE_UI_FIXTURE=$dir
 foreach($f in 'index.html','style.css','workspace.css','team-workspace.css','agent-roster.css'){Copy-Item -LiteralPath (Join-Path $PSScriptRoot $f) -Destination $dir}
 $bun=(Get-Command bun.exe -ErrorAction Stop).Source
 & $bun build (Join-Path $PSScriptRoot 'ui.jsx') --target=browser --outfile (Join-Path $dir 'ui.js')
 if($LASTEXITCODE){throw 'Image UI build failed'}
 $out=Join-Path $dir 'ui.log'; $err=Join-Path $dir 'ui.err'
 $p=Start-Process -FilePath (Join-Path $root 'node_modules\electron\dist\electron.exe') -ArgumentList ('"'+(Join-Path $PSScriptRoot 'verify-image-composer-renderer.cjs')+'"') -WorkingDirectory $root -WindowStyle Hidden -RedirectStandardOutput $out -RedirectStandardError $err -PassThru
 $null=$p.Handle; if(!$p.WaitForExit(75000)){$p.Kill();throw "Image UI fixture timeout: $dir"}
 $p.Refresh();Get-Content -LiteralPath $out,$err -Encoding UTF8
 if($p.ExitCode -ne 0 -or !(Select-String -LiteralPath $out -SimpleMatch $marker -Quiet)){throw "Image UI fixture failed: $dir"}
 "Synthetic screenshots and logs: $dir"
}finally{$env:MANBO_DROP_FIXTURE_MODE=$priorMode;[Environment]::SetEnvironmentVariable('MANBO_IMAGE_UI_FIXTURE',$prev,'Process')}
