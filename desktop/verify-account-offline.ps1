# Runs only the isolated desktop account UI scenario. No real credentials,
# no browser launch, no model calls, no installation updates.
param([switch]$SkipBuild)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$previous = @{}
foreach ($name in 'MANBO_UI_TEST','MANBO_P2_OFFLINE_TEST','MANBO_API_KEY','MANBO_IMAGE_API_KEY') {
    $previous[$name] = [Environment]::GetEnvironmentVariable($name, 'Process')
}
Push-Location -LiteralPath $root
try {
    $bun = (Get-Command bun.exe -ErrorAction SilentlyContinue | Select-Object -First 1).Source
    if (-not $bun) { throw 'Install Bun 1.4.2 and add bun.exe to PATH' }
    $electron = Join-Path $root 'node_modules\electron\dist\electron.exe'
    if (-not (Test-Path -LiteralPath $bun) -or -not (Test-Path -LiteralPath $electron)) {
        throw 'Bun or local Electron missing'
    }
    # Only these synthetic fixtures can be used by the test branch.
    $env:MANBO_UI_TEST='1'
    $env:MANBO_P2_OFFLINE_TEST='1'
    Remove-Item Env:MANBO_API_KEY -ErrorAction SilentlyContinue
    Remove-Item Env:MANBO_IMAGE_API_KEY -ErrorAction SilentlyContinue
    if (!$SkipBuild) {
        & $bun desktop/build.mjs --ui
        if ($LASTEXITCODE -ne 0) { throw 'Development UI build failed' }
    }
    $log = Join-Path $env:TEMP ('manbo-p2-isolated-'+[Guid]::NewGuid().ToString('N'))
    $stdout = $log+'.stdout.log'
    $stderr = $log+'.stderr.log'
    $p = Start-Process -FilePath $electron -ArgumentList 'build' -WorkingDirectory $root -RedirectStandardOutput $stdout -RedirectStandardError $stderr -WindowStyle Hidden -PassThru
    $null=$p.Handle
    if (-not $p.WaitForExit(75000)) { $p.Kill(); throw 'Isolated Electron test timeout' }
    $p.Refresh()
    Get-Content -LiteralPath $stdout
    Get-Content -LiteralPath $stderr
    if ($p.ExitCode -ne 0 -or -not (Select-String -LiteralPath $stdout -SimpleMatch 'MANBO OFFLINE ACCOUNT UI PASS' -Quiet)) {
        throw 'Isolated Electron test failed'
    }
} finally {
    foreach ($name in $previous.Keys) { [Environment]::SetEnvironmentVariable($name,$previous[$name],'Process') }
    Pop-Location
}
