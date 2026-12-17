# SpotMi3 updater - Windows PowerShell
$ErrorActionPreference = "Stop"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$repoZip = "https://github.com/fahmieabdrahim/SpotMi3/archive/refs/heads/main.zip"
$tempZip = Join-Path $env:TEMP "SpotMi3-update.zip"
$tempDir = Join-Path $env:TEMP "SpotMi3-update"

Write-Host ""
Write-Host "SpotMi3 Updater" -ForegroundColor Cyan
Write-Host "Pilih folder SpotMi3 yang digunakan oleh Chrome (folder yang mengandungi manifest.json)." -ForegroundColor Yellow
Add-Type -AssemblyName System.Windows.Forms
$dialog = New-Object System.Windows.Forms.FolderBrowserDialog
$dialog.Description = "Pilih folder extension SpotMi3 (Load unpacked)"
if ($dialog.ShowDialog() -ne [System.Windows.Forms.DialogResult]::OK) {
    Write-Host "Dibatalkan."
    Read-Host "Tekan Enter untuk keluar"
    exit
}
$target = $dialog.SelectedPath
if (-not (Test-Path (Join-Path $target "manifest.json"))) { throw "Folder dipilih tidak mengandungi manifest.json." }

$backup = Join-Path (Split-Path $target -Parent) ("SpotMi3-backup-" + (Get-Date -Format "yyyyMMdd-HHmmss"))
Write-Host "Membuat salinan keselamatan..." -ForegroundColor Cyan
Copy-Item -LiteralPath $target -Destination $backup -Recurse -Force
Write-Host "Backup disimpan di: $backup" -ForegroundColor Green

Write-Host "Memuat turun versi terkini..." -ForegroundColor Cyan
Invoke-WebRequest -Uri $repoZip -OutFile $tempZip
if (Test-Path $tempDir) { Remove-Item $tempDir -Recurse -Force }
Expand-Archive -Path $tempZip -DestinationPath $tempDir -Force
$source = Join-Path $tempDir "SpotMi3-main"
if (-not (Test-Path (Join-Path $source "manifest.json"))) { throw "Pakej GitHub tidak mempunyai struktur yang dijangka." }

Get-ChildItem -LiteralPath $source -Force | ForEach-Object {
    Copy-Item -LiteralPath $_.FullName -Destination $target -Recurse -Force
}
Remove-Item $tempZip -Force -ErrorAction SilentlyContinue
Remove-Item $tempDir -Recurse -Force -ErrorAction SilentlyContinue

Write-Host ""
Write-Host "Kemas kini selesai. Data pendaftaran dan tetapan Chrome tidak dipadam." -ForegroundColor Green
Write-Host "Buka chrome://extensions/ dan tekan Reload pada SpotMi3." -ForegroundColor Yellow
Start-Process "chrome://extensions/"
Read-Host "Tekan Enter untuk tutup"
