# Drives original P74 stage harness with benign, local native process fixtures.
# All workspace writes remain in D:\Manbo-Test-Archive\p74-temp. No real provider/domain calls.
param([string[]]$Phases=@('flow','flow-reopen','buildclock','accept','decline','ignore','stale','denied','full','dependent','stop','timeout','nonzero','permission-scan','crash','crash-reopen','scope'),[string]$TestBuild)
$ErrorActionPreference='Stop'
$names=@($Phases | ForEach-Object {if($_ -notmatch '^(flow(-reopen)?|delivery(-reopen)?|document(-reopen|-cancel)?|wait-(auto|manual|stop|revoke)|buildclock|accept|decline|ignore|stale|denied|full|dependent|stop|timeout|nonzero|permission-scan|crash(-reopen)?|scope)$'){throw "Unknown terminal fixture phase: $_"};'shell-'+$_})
& (Join-Path $PSScriptRoot 'verify-p74-e2e.ps1') -Phases $names -TestBuild $TestBuild
