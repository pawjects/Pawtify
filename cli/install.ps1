$ErrorActionPreference = "Stop"

# Pawtify CLI — Universal Windows installer via curl.exe
# Usage (PowerShell):
#   curl.exe -fsSL https://pawtify-meow.vercel.app/install.ps1 | powershell -Command -

$PawtifyHome = Join-Path $HOME ".pawtify"
$CliDir = Join-Path $PawtifyHome "cli"
$VenvDir = Join-Path $PawtifyHome "venv"
$BinDir = Join-Path $PawtifyHome "bin"

New-Item -ItemType Directory -Force -Path $CliDir, $BinDir | Out-Null

function Download-PawtifyFile {
    param([string]$FileName, [string]$DestPath)
    $urls = @()
    if ($env:PAWTIFY_BASE_URL) {
        $urls += "$($env:PAWTIFY_BASE_URL.TrimEnd('/'))/$FileName"
    }
    $urls += "https://pawtify-meow.vercel.app/cli/$FileName"
    $urls += "https://raw.githubusercontent.com/pawjects/Pawtify/main/cli/$FileName"

    foreach ($url in $urls) {
        try {
            & curl.exe -fsSL $url -o $DestPath
            if ($LASTEXITCODE -eq 0 -and (Test-Path $DestPath) -and ((Get-Item $DestPath).Length -gt 0)) {
                return
            }
        } catch {}
    }
    throw "Failed to download $FileName from all mirrors."
}

Write-Host "[pawtify] Downloading Pawtify CLI..." -ForegroundColor Green
Download-PawtifyFile -FileName "pawtify.py" -DestPath (Join-Path $CliDir "pawtify.py")
Download-PawtifyFile -FileName "requirements.txt" -DestPath (Join-Path $CliDir "requirements.txt")

$PythonExe = $null
foreach ($cand in @("python", "python3", "py")) {
    $cmd = Get-Command $cand -ErrorAction SilentlyContinue
    if ($cmd) {
        $PythonExe = $cmd.Source
        break
    }
}
if (-not $PythonExe) {
    throw "Python 3.8+ is required. Install Python from https://python.org or 'winget install Python.Python.3.12'."
}

Write-Host "[pawtify] Creating isolated Python virtual environment..." -ForegroundColor Green
if (-not (Test-Path (Join-Path $VenvDir "Scripts\python.exe"))) {
    & $PythonExe -m venv $VenvDir
}
$VenvPython = Join-Path $VenvDir "Scripts\python.exe"

Write-Host "[pawtify] Installing dependencies..." -ForegroundColor Green
& $VenvPython -m pip install --upgrade --no-cache-dir --disable-pip-version-check -r (Join-Path $CliDir "requirements.txt")

$LauncherCmd = Join-Path $BinDir "pawtify.cmd"
@"
@echo off
"$VenvPython" "$CliDir\pawtify.py" %*
"@ | Set-Content -Path $LauncherCmd -Encoding ASCII

$UserPath = [Environment]::GetEnvironmentVariable("Path", "User")
if (-not $UserPath -or ($UserPath -notlike "*$BinDir*")) {
    $NewPath = if ($UserPath) { "$UserPath;$BinDir" } else { $BinDir }
    [Environment]::SetEnvironmentVariable("Path", $NewPath, "User")
    $env:Path = "$env:Path;$BinDir"
}

if (-not (Get-Command mpv -ErrorAction SilentlyContinue)) {
    Write-Host "[pawtify] Note: mpv not found. Install it for full audio controls: winget install shinchiro.mpv" -ForegroundColor Yellow
}

& $VenvPython (Join-Path $CliDir "pawtify.py") --doctor
Write-Host "[pawtify] Installed! Open a new terminal and run 'pawtify'." -ForegroundColor Green
