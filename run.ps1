param(
    [ValidateSet("smoke", "models", "test", "check", "desktop", "build", "pack")]
    [string]$Task = "test"
)
$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8
$bun = (Get-Command bun.exe -ErrorAction SilentlyContinue | Select-Object -First 1).Source
if (-not $bun) { throw "Install Bun 1.4.2 and add it to PATH." }
if (-not (Test-Path -LiteralPath $bun)) { throw "Bun not found" }
$previous = $env:MANBO_API_KEY
$oldPath = $env:Path
$env:Path = (Split-Path $bun) + ";" + $oldPath
Push-Location $PSScriptRoot
try {
    if ($Task -in "smoke","models" -and -not $previous -and -not (Test-Path -LiteralPath ".env")) {
        $secure = Read-Host "Manbo API Key" -AsSecureString
        $env:MANBO_API_KEY = [System.Net.NetworkCredential]::new("", $secure).Password
    }
    if ($Task -eq "test") {
        # Explicit project test paths, never scan artifacts, downloaded
        # package caches, installed fixture trees, or vendor dependencies.
        $tests = @(Get-ChildItem -Path @("desktop","src") -Recurse -File |
            Where-Object { $_.Name -match '\.test\.(?:mjs|cjs|js|ts|tsx|jsx)$' -and $_.FullName -notmatch '[\\/]node_modules[\\/]' } |
            Sort-Object FullName | ForEach-Object { $_.FullName })
        if (!$tests.Count) { throw "No project tests found" }
        & $bun test @tests
        if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
        # PowerShell process/pipe and regexp watchdog integration must use
        # the desktop's real Electron/Node/V8 engine, not Bun/JavaScriptCore.
        $electron = Join-Path $PSScriptRoot 'node_modules\electron\dist\electron.exe'
        if (!(Test-Path -LiteralPath $electron)) { throw 'Run bun run prepare:electron before integration tests.' }
        $oldRunAsNode=$env:ELECTRON_RUN_AS_NODE
        try {
            $env:ELECTRON_RUN_AS_NODE='1'
            # electron.exe is a GUI-subsystem binary on Windows. '&' can
            # return before exit in a noninteractive shell; wait on the actual
            # process handle and require a complete TAP summary.
            $fixture = Join-Path $env:TEMP ('manbo-node-tests-' + [guid]::NewGuid().ToString('N'))
            New-Item -ItemType Directory -Path $fixture | Out-Null
            $stdout=Join-Path $fixture 'tests.tap'; $stderr=Join-Path $fixture 'tests.err'
            $p=Start-Process -FilePath $electron -ArgumentList @('--test','--test-isolation=none','--test-concurrency=1','--test-reporter=tap','desktop/terminal-runtime.integration.mjs','desktop/verification-check.integration.mjs','desktop/terminal-job.integration.mjs','desktop/tools.integration.mjs','desktop/workspace-search.integration.mjs') -WorkingDirectory $PSScriptRoot -WindowStyle Hidden -RedirectStandardOutput $stdout -RedirectStandardError $stderr -PassThru
            $null=$p.Handle
            if (!$p.WaitForExit(480000)) { $p.Kill(); throw "Native integration suite timed out; logs: $fixture" }
            $p.Refresh()
            Get-Content -Encoding UTF8 -LiteralPath $stdout,$stderr
            $tap=Get-Content -Encoding UTF8 -LiteralPath $stdout -Raw
            $total=[regex]::Match($tap,'(?m)^# tests (\d+)\s*$')
            $pass=[regex]::Match($tap,'(?m)^# pass (\d+)\s*$')
            if ($p.ExitCode -ne 0 -or !$total.Success -or !$pass.Success -or [int]$total.Groups[1].Value -lt 22 -or $total.Groups[1].Value -ne $pass.Groups[1].Value -or $tap -notmatch '(?m)^# fail 0\s*$' -or $tap -notmatch '(?m)^# cancelled 0\s*$' -or $tap -notmatch '(?m)^# skipped 0\s*$') { throw "Native integration suite failed or produced an incomplete result; logs: $fixture" }
            $global:LASTEXITCODE=0
        } finally { $env:ELECTRON_RUN_AS_NODE=$oldRunAsNode }
    } else { & $bun run $Task }
    $code = $LASTEXITCODE
} finally {
    $env:Path = $oldPath
    $env:MANBO_API_KEY = $previous
    Pop-Location
}
exit $code
