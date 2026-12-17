# SpotMi3 Updater - Windows PowerShell
# Mengesan folder unpacked SpotMi3 melalui profil Chrome secara automatik.
$ErrorActionPreference = "Stop"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$repoZip = "https://github.com/fahmieabdrahim/SpotMi3/archive/refs/heads/main.zip"
$versionUrl = "https://raw.githubusercontent.com/fahmieabdrahim/SpotMi3/main/version.json"
$tempZip = Join-Path $env:TEMP "SpotMi3-update.zip"
$tempDir = Join-Path $env:TEMP ("SpotMi3-update-" + [guid]::NewGuid().ToString("N"))

function Stop-WithMessage([string]$Message) {
    Write-Host ""
    Write-Host $Message -ForegroundColor Red
    Read-Host "Tekan Enter untuk keluar"
    exit 1
}

Write-Host ""
Write-Host "SpotMi3 Updater" -ForegroundColor Cyan
Write-Host "Mengesan pemasangan SpotMi3 dalam profil Google Chrome..." -ForegroundColor Yellow

$chromeUserData = Join-Path $env:LOCALAPPDATA "Google\Chrome\User Data"
if (-not (Test-Path $chromeUserData)) {
    Stop-WithMessage "Folder data Google Chrome tidak ditemui pada komputer ini."
}

$candidates = @()
$profiles = Get-ChildItem -LiteralPath $chromeUserData -Directory -ErrorAction SilentlyContinue |
    Where-Object { $_.Name -eq "Default" -or $_.Name -like "Profile *" }

foreach ($profile in $profiles) {
    $preferencesPath = Join-Path $profile.FullName "Preferences"
    if (-not (Test-Path $preferencesPath)) { continue }
    try {
        $preferences = Get-Content -LiteralPath $preferencesPath -Raw | ConvertFrom-Json
        $settings = $preferences.extensions.settings
        if ($null -eq $settings) { continue }
        foreach ($extension in $settings.PSObject.Properties) {
            $extensionPath = $extension.Value.path
            if ([string]::IsNullOrWhiteSpace($extensionPath)) { continue }
            $manifestPath = Join-Path $extensionPath "manifest.json"
            if (-not (Test-Path -LiteralPath $manifestPath)) { continue }
            try {
                $manifest = Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json
                if ($manifest.name -eq "SpotMi3") {
                    $candidates += [PSCustomObject]@{
                        Path = (Resolve-Path -LiteralPath $extensionPath).Path
                        Profile = $profile.Name
                        Version = $manifest.version
                    }
                }
            } catch { }
        }
    } catch {
        Write-Host "Tidak dapat membaca profil $($profile.Name); profil ini dilangkau." -ForegroundColor DarkYellow
    }
}

$candidates = @($candidates | Sort-Object Path -Unique)
if ($candidates.Count -eq 0) {
    Stop-WithMessage "Pemasangan SpotMi3 tidak ditemui. Pastikan extension dipasang melalui Load unpacked dan Google Chrome pernah dibuka."
}

if ($candidates.Count -eq 1) {
    $target = $candidates[0].Path
} else {
    Write-Host ""
    Write-Host "Lebih daripada satu pemasangan SpotMi3 ditemui:" -ForegroundColor Yellow
    for ($i = 0; $i -lt $candidates.Count; $i++) {
        Write-Host ("[{0}] Profil: {1} | Versi: {2} | {3}" -f ($i + 1), $candidates[$i].Profile, $candidates[$i].Version, $candidates[$i].Path)
    }
    $choice = Read-Host "Pilih nombor pemasangan untuk dikemas kini"
    $number = 0
    if (-not [int]::TryParse($choice, [ref]$number) -or $number -lt 1 -or $number -gt $candidates.Count) {
        Stop-WithMessage "Pilihan tidak sah. Tiada fail diubah."
    }
    $target = $candidates[$number - 1].Path
}

Write-Host ""
Write-Host "Folder dikesan:" -ForegroundColor Green
Write-Host $target

try {
    Write-Host "Menyemak versi terkini..." -ForegroundColor Cyan
    $release = Invoke-RestMethod -Uri $versionUrl -Method Get
    if (-not $release.version) { throw "Maklumat versi GitHub tidak sah." }
    $installedManifest = Get-Content -LiteralPath (Join-Path $target "manifest.json") -Raw | ConvertFrom-Json
    if ([version]$release.version -le [version]$installedManifest.version) {
        Write-Host "SpotMi3 sudah menggunakan versi terkini ($($installedManifest.version))." -ForegroundColor Green
        Read-Host "Tekan Enter untuk keluar"
        exit 0
    }

    Write-Host "Versi baharu: $($release.version)" -ForegroundColor Green
    Write-Host "Muat turun pakej..." -ForegroundColor Cyan
    Invoke-WebRequest -Uri $repoZip -OutFile $tempZip -UseBasicParsing
    Expand-Archive -LiteralPath $tempZip -DestinationPath $tempDir -Force
    $source = Join-Path $tempDir "SpotMi3-main"
    $newManifestPath = Join-Path $source "manifest.json"
    if (-not (Test-Path -LiteralPath $newManifestPath)) { throw "Pakej GitHub tidak mempunyai manifest.json." }
    $newManifest = Get-Content -LiteralPath $newManifestPath -Raw | ConvertFrom-Json
    if ($newManifest.name -ne "SpotMi3" -or $newManifest.version -ne $release.version) {
        throw "Pengesahan pakej gagal. Tiada fail pemasangan diubah."
    }

    $backup = Join-Path (Split-Path $target -Parent) ("SpotMi3-backup-" + (Get-Date -Format "yyyyMMdd-HHmmss"))
    Write-Host "Membuat backup..." -ForegroundColor Cyan
    Copy-Item -LiteralPath $target -Destination $backup -Recurse -Force

    Write-Host "Menggantikan fail extension..." -ForegroundColor Cyan
    Get-ChildItem -LiteralPath $target -Force | Remove-Item -Recurse -Force
    Get-ChildItem -LiteralPath $source -Force | ForEach-Object {
        Copy-Item -LiteralPath $_.FullName -Destination $target -Recurse -Force
    }

    Write-Host ""
    Write-Host "SpotMi3 berjaya dikemas kini ke versi $($newManifest.version)." -ForegroundColor Green
    Write-Host "Backup lama: $backup" -ForegroundColor DarkGray
    Write-Host "Buka chrome://extensions/ dan tekan Reload pada SpotMi3." -ForegroundColor Yellow
    Start-Process "chrome://extensions/"
} catch {
    Write-Host ""
    Write-Host ("Kemas kini gagal: " + $_.Exception.Message) -ForegroundColor Red
    Write-Host "Jika fail telah diganti, pulihkan daripada folder backup jika tersedia." -ForegroundColor Yellow
} finally {
    Remove-Item $tempZip -Force -ErrorAction SilentlyContinue
    Remove-Item $tempDir -Recurse -Force -ErrorAction SilentlyContinue
}
Read-Host "Tekan Enter untuk tutup"
