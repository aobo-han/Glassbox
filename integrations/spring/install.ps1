$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$base = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../../.workbench/spring-tools'))
New-Item -ItemType Directory -Force $base | Out-Null
if (!(Test-Path (Join-Path $base 'jdk'))) {
  $zip = Join-Path $base 'jdk.zip'
  Invoke-WebRequest 'https://api.adoptium.net/v3/binary/latest/21/ga/windows/x64/jdk/hotspot/normal/eclipse' -OutFile $zip
  Expand-Archive $zip (Join-Path $base 'jdk') -Force
  Remove-Item -LiteralPath $zip
}
if (!(Test-Path (Join-Path $base 'maven'))) {
  $zip = Join-Path $base 'maven.zip'
  Invoke-WebRequest 'https://archive.apache.org/dist/maven/maven-3/3.9.9/binaries/apache-maven-3.9.9-bin.zip' -OutFile $zip
  Expand-Archive $zip (Join-Path $base 'maven') -Force
  Remove-Item -LiteralPath $zip
}
Write-Host "Spring tools ready: $base"
