$ErrorActionPreference = 'Stop'
$sqlDir = $PSScriptRoot
$root = (Resolve-Path (Join-Path $sqlDir '../..')).Path
$tempDir = Join-Path $root '.workbench/engines/temp'
New-Item -ItemType Directory -Force $tempDir | Out-Null
Push-Location $sqlDir
$oldTemp = $env:TEMP
$oldTmp = $env:TMP
try {
    npm ci --no-audit --no-fund
    if ($LASTEXITCODE -ne 0) { throw 'npm ci failed' }
    $env:TEMP = $tempDir
    $env:TMP = $tempDir
    node ./download-mysql.mjs
    if ($LASTEXITCODE -ne 0) { throw 'MySQL download failed' }
} finally {
    $env:TEMP = $oldTemp
    $env:TMP = $oldTmp
    Pop-Location
}
