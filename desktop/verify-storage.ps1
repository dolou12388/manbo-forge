param([switch]$Baseline,[switch]$Idle)
$ErrorActionPreference='Stop'
$root=Split-Path $PSScriptRoot
$dir=Join-Path $env:TEMP ('forge-storage-'+[guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $dir|Out-Null
$previous=@{}
foreach($name in 'FORGE_STORAGE_TEST','FORGE_STORAGE_BASELINE','FORGE_STORAGE_IDLE','NODE_PATH'){
  $previous[$name]=[Environment]::GetEnvironmentVariable($name,'Process')
}
try{
  $env:FORGE_STORAGE_IDLE=[int]$Idle.IsPresent
  $env:FORGE_STORAGE_TEST=$dir
  $env:FORGE_STORAGE_BASELINE=[int]$Baseline.IsPresent
  Copy-Item -LiteralPath "$PSScriptRoot\style.css" -Destination $dir
  $entry=Join-Path $dir 'entry.jsx'
  $media=Join-Path $PSScriptRoot 'media-ui.jsx'
  if($Baseline){
    git -C $root show e771f80:desktop/media-ui.jsx | Out-File -LiteralPath "$dir\old.jsx" -Encoding utf8
    if($LASTEXITCODE){throw 'Missing baseline'}
    $media="$dir\old.jsx"
  }
  $env:NODE_PATH=Join-Path $root 'node_modules'
  $ui=$media.Replace('\','/')
  "import React from 'react';import {createRoot} from 'react-dom/client';import {MediaLibrary} from '$ui';createRoot(document.getElementById('root')).render(<MediaLibrary sid='fixture' back={()=>{}}/>)" | Out-File -LiteralPath $entry -Encoding utf8
  & bun build $entry --target=browser --outfile "$dir\ui.js"
  if($LASTEXITCODE){throw 'Build failed'}
  $p=Start-Process -FilePath "$root\node_modules\electron\dist\electron.exe" -ArgumentList ('"'+(Join-Path $PSScriptRoot 'verify-storage.cjs')+'"') -WorkingDirectory $root -WindowStyle Hidden -RedirectStandardOutput "$dir\log.txt" -RedirectStandardError "$dir\err.txt" -PassThru
  $null=$p.Handle
  if(!$p.WaitForExit(130000)){throw "Timeout $dir"}
  $p.Refresh()
  Get-Content -LiteralPath "$dir\log.txt","$dir\err.txt" -Encoding utf8
  if($p.ExitCode -ne 0 -or !(Test-Path -LiteralPath "$dir\metrics.json")){throw "Failed $dir"}
  "Evidence $dir"
}finally{
  foreach($name in $previous.Keys){[Environment]::SetEnvironmentVariable($name,$previous[$name],'Process')}
}
