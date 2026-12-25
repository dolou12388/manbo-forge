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
    } else { & $bun run $Task }
    $code = $LASTEXITCODE
} finally {
    $env:Path = $oldPath
    $env:MANBO_API_KEY = $previous
    Pop-Location
}
exit $code
