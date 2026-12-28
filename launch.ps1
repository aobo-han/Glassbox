param([switch]$Fullstack,[string]$Folder,[switch]$Features)
$ErrorActionPreference = 'Stop'
$url = 'http://127.0.0.1:43191/'
$targetUrl = $url
if ($Features) {
    $env:GLASSBOX_PORT = '43193'
    $url = 'http://127.0.0.1:43193/'
    $targetUrl = $url + '#features=reading'
    if ($Folder) {
        $bound = Get-Item -LiteralPath $Folder -ErrorAction Stop
        if (-not $bound.PSIsContainer) { throw '请选择本机工程目录。' }
        $env:GLASSBOX_FEATURE_ROOT = $bound.FullName
        $env:GLASSBOX_PORT = '43194'
        $url = 'http://127.0.0.1:43194/'
        $targetUrl = $url + '#features=workspace'
    }
}
if ($Fullstack) {
    if (-not $Folder) {
        Add-Type -AssemblyName System.Windows.Forms
        $picker = New-Object System.Windows.Forms.FolderBrowserDialog
        $picker.Description = '选择可信项目的根目录。将在本机启动 Node.js、Spring Boot 或 Flask 后端和临时数据库。'
        $picker.ShowNewFolderButton = $false
        try {
            if ($picker.ShowDialog() -ne 'OK') { exit 0 }
            $Folder = $picker.SelectedPath
        } finally { $picker.Dispose() }
    }
    $previous = [Console]::OutputEncoding
    try {
        [Console]::OutputEncoding = [Text.Encoding]::UTF8
        $slug = & node.exe (Join-Path $PSScriptRoot 'integrations/live/open.mjs') $Folder
        if ($LASTEXITCODE -ne 0 -or $slug -notmatch '^local-[a-f0-9]{16}$') { throw '无法接入所选目录，请参考 docs/Glassbox-Live-Register.md。' }
        $targetUrl = $url + '#live=' + $slug
    } finally { [Console]::OutputEncoding = $previous }
}

function Test-Glassbox {
    try {
        $info = Invoke-RestMethod -Uri ($url + 'api/status') -UseBasicParsing -MaximumRedirection 0 -TimeoutSec 2
        if ($Features -and $Folder -and $info.workspace -ne $bound.Name) {
            Write-Warning '本机工程端口正在使用，请先关闭上一个工程服务。'
            return $false
        }
        return $info.product -eq 'glassbox-research' -and (-not $Features -or $info.features)
    } catch { return $false }
}

function Find-CodexCli {
    $cliPath = $env:CODEX_APP_RUNTIME_CLI_PATH
    if ($cliPath -match '^[A-Za-z]:\\.+\\codex\.exe$' -and (Test-Path -LiteralPath $cliPath -PathType Leaf)) {
        return $cliPath
    }
    $package = Get-AppxPackage -Name OpenAI.Codex | Select-Object -First 1
    if ($package.InstallLocation) {
        $candidate = Join-Path $package.InstallLocation 'app\resources\codex.exe'
        if (Test-Path -LiteralPath $candidate -PathType Leaf) { return $candidate }
    }
}

function Open-Glassbox {
    Write-Host "Glassbox Studio: $targetUrl"
    try { Start-Process -FilePath $targetUrl }
    catch { Write-Host '请在浏览器中打开上面的网址。' }
}

if (Test-Glassbox) {
    Open-Glassbox
    exit 0
}

Set-Location -LiteralPath $PSScriptRoot
$node = Get-Command node.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $node) { throw '没有找到 Node.js，请安装 Node.js 24 后再启动。' }
if (-not (Test-Path -LiteralPath 'server.mjs' -PathType Leaf)) { throw '找不到 server.mjs，请先解压完整的 Glassbox Research 文件夹。' }
$env:CODEX_APP_RUNTIME_CLI_PATH = Find-CodexCli
if (-not $env:CODEX_APP_RUNTIME_CLI_PATH) { Write-Warning '未找到本机 Codex，智能分析可能不可用。' }

# Keep Node attached to this console so closing the window also stops the server.
$start = New-Object System.Diagnostics.ProcessStartInfo
$start.FileName = $node.Source
$start.WorkingDirectory = $PSScriptRoot
$start.Arguments = 'server.mjs'
$start.UseShellExecute = $false
$server = [System.Diagnostics.Process]::Start($start)
try {
    $timer = [System.Diagnostics.Stopwatch]::StartNew()
    while (-not (Test-Glassbox)) {
        if ($server.HasExited) { throw "服务未能启动，请检查上面的报错和端口占用情况：$url" }
        if ($timer.Elapsed.TotalSeconds -ge 25) { throw '服务启动超时，请检查上面的报错。' }
        Start-Sleep -Milliseconds 250
    }
    Open-Glassbox
    Write-Host '使用期间请保留此窗口。关闭窗口可停止服务。'
    while (-not $server.WaitForExit(500)) {}
} finally {
    if (-not $server.HasExited) { $server.Kill() }
    $server.Dispose()
}
