$ErrorActionPreference = 'Stop'
$cache = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../../.workbench/engines/redis'))
$dest = Join-Path $cache 'valkey-9.2.2'
$exe = Join-Path $dest 'Valkey-9.2.2-Windows-x64-cygwin/valkey-server.exe'
if (Test-Path -LiteralPath $exe) { exit 0 }
New-Item -ItemType Directory -Force $cache | Out-Null
$zip = Join-Path $cache 'valkey.zip'
$url = 'https://github.com/valkey-windows/valkey-windows/releases/download/9.2.2/Valkey-9.2.2-Windows-x64-cygwin.zip'
$hash = '5e0ab30169bf983fcb0c6fdf3e9d2733c0020bf9524af9af4e14639bc5faaec9'
if (!(Test-Path -LiteralPath $zip) -or (Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash -ne $hash) {
  Invoke-WebRequest -Uri $url -OutFile $zip
}
if ((Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash -ne $hash) { throw 'Valkey archive checksum mismatch' }
Expand-Archive -LiteralPath $zip -DestinationPath $dest -Force
if (!(Test-Path -LiteralPath $exe)) { throw 'Valkey executable missing' }
