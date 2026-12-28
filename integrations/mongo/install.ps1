$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../../.workbench/engines/mongo'))
$version = '8.0.12'
$archive = Join-Path $root 'mongodb.zip'
$url = "https://fastdl.mongodb.org/windows/mongodb-windows-x86_64-$version.zip"
New-Item -ItemType Directory -Force (Join-Path $root 'bin') | Out-Null
try {
  & curl.exe --fail --location --silent --show-error $url --output $archive
  if ($LASTEXITCODE -ne 0) { throw 'MongoDB download failed' }
  & curl.exe --fail --location --silent --show-error "$url.sha256" --output "$archive.sha256"
  if ($LASTEXITCODE -ne 0) { throw 'MongoDB checksum download failed' }
  $expected = ((Get-Content "$archive.sha256" -Raw).Trim() -split '\s+')[0]
  if ((Get-FileHash $archive -Algorithm SHA256).Hash -ne $expected) { throw 'MongoDB checksum mismatch' }
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  $zip = [IO.Compression.ZipFile]::OpenRead($archive)
  try {
    $entry = $zip.Entries | Where-Object { $_.FullName -match '/bin/mongod\.exe$' } | Select-Object -First 1
    if (!$entry) { throw 'mongod.exe missing from archive' }
    [IO.Compression.ZipFileExtensions]::ExtractToFile($entry, (Join-Path $root 'bin/mongod.exe'), $true)
  } finally { $zip.Dispose() }
} finally {
  Remove-Item -LiteralPath $archive, "$archive.sha256" -Force -ErrorAction SilentlyContinue
}
