param(
  [string]$EvidenceDir = (Join-Path ([IO.Path]::GetTempPath()) ('forge-snapshot-ui-'+[guid]::NewGuid().ToString('N'))),
  [string]$Bun = 'bun'
)
$ErrorActionPreference='Stop'
$repo=(Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$dest=[IO.Directory]::CreateDirectory([IO.Path]::GetFullPath($EvidenceDir)).FullName
$names=@('APPDATA','LOCALAPPDATA','TEMP','TMP','ELECTRON_RUN_AS_NODE','MANBO_API_KEY','MANBO_IMAGE_API_KEY');$old=@{}
foreach($k in $names){$old[$k]=[Environment]::GetEnvironmentVariable($k,'Process')}
Push-Location $repo
try{
  foreach($k in @('APPDATA','LOCALAPPDATA','TEMP','TMP')){
    $path=[IO.Directory]::CreateDirectory((Join-Path $dest $k)).FullName
    [Environment]::SetEnvironmentVariable($k,$path,'Process')
  }
  foreach($k in @('ELECTRON_RUN_AS_NODE','MANBO_API_KEY','MANBO_IMAGE_API_KEY')){Remove-Item -LiteralPath ('Env:'+$k) -ErrorAction SilentlyContinue}
  & $Bun build desktop/snapshot-lab.jsx --minify --target=browser --outfile (Join-Path $dest 'lab.js')
  if($LASTEXITCODE -ne 0){throw 'Snapshot renderer fixture did not build.'}
  $html=Get-Content -LiteralPath desktop/index.html -Raw -Encoding utf8
  $styles=[regex]::Matches($html,'<link rel="stylesheet" href="([a-z0-9-]+\.css)">')
  foreach($m in $styles){Copy-Item -LiteralPath (Join-Path 'desktop' $m.Groups[1].Value) -Destination $dest -Force}
  # Standalone verification can run before the integrating build has added the link.
  if($html -notmatch 'href="snapshot-dialog\.css"'){
    Copy-Item -LiteralPath 'desktop/snapshot-dialog.css' -Destination $dest -Force
    $html=$html.Replace('</head>','<link rel="stylesheet" href="snapshot-dialog.css"></head>')
  }
  [IO.File]::WriteAllText((Join-Path $dest 'snapshot-lab.html'),$html.Replace('src="ui.js"','src="lab.js"'),[Text.UTF8Encoding]::new($false))
  $stdout=Join-Path $dest 'verify.log';$stderr=Join-Path $dest 'errors.log'
  $p=Start-Process -FilePath (Join-Path $repo 'node_modules/electron/dist/electron.exe') -ArgumentList @('desktop/snapshot-verify.cjs',('"'+$dest+'"')) -WorkingDirectory $repo -WindowStyle Hidden -RedirectStandardOutput $stdout -RedirectStandardError $stderr -PassThru
  $null=$p.Handle;if(!$p.WaitForExit(45000)){$p.Kill();throw 'Synthetic snapshot UI test timed out.'}
  $p.Refresh();Get-Content -LiteralPath $stdout,$stderr -Encoding utf8
  if($p.ExitCode -ne 0 -or !(Select-String -LiteralPath $stdout -SimpleMatch '"scopeRelease": true' -Quiet)){throw "Snapshot verification failed: $dest"}
  Write-Host "Synthetic snapshot UI PASS: $dest"
}finally{
  foreach($k in $names){if($null -eq $old[$k]){Remove-Item -LiteralPath ('Env:'+$k) -ErrorAction SilentlyContinue}else{[Environment]::SetEnvironmentVariable($k,$old[$k],'Process')}}
  Pop-Location
}
