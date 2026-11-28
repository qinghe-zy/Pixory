param(
  [string]$HostName = "mist01.com",
  [string]$Server = "20.78.128.220",
  [string]$User = "qinghe",
  [string]$KeyPath = "D:\Project\keys\微软服务器\qinghe_key.pem",
  [string]$ApkPath = "",
  [string]$Version = ""
)

$ErrorActionPreference = "Stop"

$repoRoot = Split-Path -Parent $PSScriptRoot
$docsDir = Join-Path $repoRoot "docs"
$archive = Join-Path $env:TEMP "pixory-docs-$HostName.tar.gz"
$remoteRunner = Join-Path $env:TEMP "pixory-deploy-$HostName.sh"
$remoteArchive = "/tmp/pixory-docs-$HostName.tar.gz"
$remoteRunnerPath = "/tmp/pixory-deploy-$HostName.sh"
$remoteRoot = "/var/www/$HostName/html"
$remoteApkTemp = "/tmp/pixory-latest.apk"
$remoteApkFile = ""

Copy-Item -Path "$repoRoot\README.md" -Destination "$docsDir\README.md" -Force
$r = Get-Content "$docsDir\README.md" -Raw
$r = $r -replace '(?m)^.*\[官网与下载\].*?
?
', ''
$r = $r -replace '(?m)^.*官网下载区.*?
?
', "1. 直接安装使用。
"
$r = $r -replace '\]\(docs/manual\.md\)', '](?doc=manual)'
$r = $r -replace '\]\(docs/pixory-product-bid-handbook\.md\)', '](?doc=handbook)'
$r = $r -replace '\]\(docs/features\.md\)', '](?doc=feature)'
Set-Content "$docsDir\README.md" $r -Encoding UTF8
if (-not (Test-Path -LiteralPath $docsDir)) {
  throw "Docs directory not found: $docsDir"
}

if ($ApkPath) {
  $resolvedApkPath = (Resolve-Path -LiteralPath $ApkPath).Path
  if (-not $Version) {
    $packageJsonPath = Join-Path $repoRoot "package.json"
    $Version = (Get-Content -Raw -LiteralPath $packageJsonPath | ConvertFrom-Json).version
  }
  $remoteApkFile = "Pixory-v$Version.apk"
}

if (Test-Path -LiteralPath $archive) {
  Remove-Item -LiteralPath $archive -Force
}

tar -czf $archive --exclude=./assets/videos -C $docsDir .
if ($LASTEXITCODE -ne 0) { throw 'Website archive creation failed.' }
scp -o StrictHostKeyChecking=no -o ServerAliveInterval=15 -o ServerAliveCountMax=6 -i $KeyPath $archive "$User@$Server`:$remoteArchive"
if ($LASTEXITCODE -ne 0) { throw 'Website archive upload failed.' }

if ($ApkPath) {
  scp -o StrictHostKeyChecking=no -o ServerAliveInterval=15 -o ServerAliveCountMax=6 -i $KeyPath $resolvedApkPath "$User@$Server`:$remoteApkTemp"
  if ($LASTEXITCODE -ne 0) { throw 'APK upload failed.' }
}

$remoteScript = @"
set -e
sudo mkdir -p '$remoteRoot'
if [ -d '$remoteRoot/assets/videos' ]; then
  sudo mkdir -p '/tmp/pixory_assets_videos_bak'
  sudo cp -r '$remoteRoot/assets/videos' '/tmp/pixory_assets_videos_bak/'
fi
sudo find '$remoteRoot' -mindepth 1 -maxdepth 1 ! -name downloads -exec rm -rf {} +
sudo tar -xzf '$remoteArchive' -C '$remoteRoot'
if [ -d '/tmp/pixory_assets_videos_bak/videos' ]; then
  sudo mkdir -p '$remoteRoot/assets'
  sudo cp -r '/tmp/pixory_assets_videos_bak/videos' '$remoteRoot/assets/'
  sudo rm -rf '/tmp/pixory_assets_videos_bak'
fi
sudo chown -R www-data:www-data '/var/www/$HostName'
sudo find '/var/www/$HostName' -type d -exec chmod 755 {} +
sudo find '/var/www/$HostName' -type f -exec chmod 644 {} +
sudo nginx -t
sudo systemctl reload nginx
"@

if ($ApkPath) {
  $remoteScript += @"

sudo mkdir -p '$remoteRoot/downloads'
sudo mv '$remoteApkTemp' '$remoteRoot/downloads/$remoteApkFile'
sudo find '$remoteRoot/downloads' -type f -name 'Pixory-v*.apk' ! -name '$remoteApkFile' -delete
sudo chown -R www-data:www-data '$remoteRoot/downloads'
sudo chmod 755 '$remoteRoot/downloads'
sudo chmod 644 '$remoteRoot/downloads/$remoteApkFile'
"@
}

$utf8NoBom = New-Object System.Text.UTF8Encoding $false
[System.IO.File]::WriteAllText($remoteRunner, ($remoteScript -replace "`r`n", "`n"), $utf8NoBom)

scp -o StrictHostKeyChecking=no -i $KeyPath $remoteRunner "$User@$Server`:$remoteRunnerPath"
if ($LASTEXITCODE -ne 0) { throw 'Deployment runner upload failed.' }
ssh -o StrictHostKeyChecking=no -i $KeyPath "$User@$Server" "bash '$remoteRunnerPath'"
if ($LASTEXITCODE -ne 0) { throw 'Remote website deployment failed. Inspect server state before retrying.' }

Write-Host "Deployed docs to https://$HostName/"
if ($ApkPath) {
  Write-Host "Deployed latest APK to https://$HostName/downloads/$remoteApkFile"
}




