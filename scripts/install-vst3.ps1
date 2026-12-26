# Builds TabSyncBridge.vst3 in release mode and optionally installs it into
# Windows' standard VST3 folder (C:\Program Files\Common Files\VST3\) for Cubase.
param(
    [switch]$Install
)

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
Push-Location $RepoRoot

try {
    Write-Host "[TabSync] Building TabSyncBridge VST3 bundle..." -ForegroundColor Cyan
    cargo xtask bundle tabsync-vst3 --release
    if ($LASTEXITCODE -ne 0) {
        throw "cargo xtask bundle failed with exit code $LASTEXITCODE"
    }

    $SourceVst3 = Join-Path $RepoRoot "target\bundled\TabSyncBridge.vst3"
    $InnerBin = Join-Path $SourceVst3 "Contents\x86_64-win\TabSyncBridge.vst3"
    if (-not (Test-Path $InnerBin)) {
        throw "Bundled VST3 binary not found at $InnerBin"
    }

    Write-Host "[TabSync] Built successfully: $SourceVst3" -ForegroundColor Green

    if ($Install) {
        $Vst3Dir = "C:\Program Files\Common Files\VST3"
        $DestVst3 = Join-Path $Vst3Dir "TabSyncBridge.vst3"
        Write-Host "[TabSync] Installing to $DestVst3 ..." -ForegroundColor Cyan
        if (Test-Path $DestVst3) {
            Remove-Item -Recurse -Force $DestVst3
        }
        Copy-Item -Recurse -Force $SourceVst3 $DestVst3
        $DestBin = Join-Path $DestVst3 "Contents\x86_64-win\TabSyncBridge.vst3"
        if (-not (Test-Path $DestBin)) {
            throw "Installation verification failed: missing $DestBin"
        }
        Write-Host "[TabSync] Installed & verified: $DestBin" -ForegroundColor Green
        Write-Host "[TabSync] Restart Cubase (or Studio -> VST Plug-in Manager -> Rescan) to load 'TabSync Bridge'." -ForegroundColor Green
    } else {
        Write-Host ""
        Write-Host "To install for Cubase, run this script as Administrator with -Install:" -ForegroundColor Yellow
        Write-Host "  .\scripts\install-vst3.ps1 -Install"
    }
} finally {
    Pop-Location
}
