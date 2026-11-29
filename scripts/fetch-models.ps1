# Downloads Pdfium (the PDF text reader for the book library, about 7 MB) into
# %LOCALAPPDATA%\com.kiwi.companion\models. Free and open; nothing is paid.
param([switch]$AllowMetered)
$ErrorActionPreference = "Stop"

$root = Join-Path $env:LOCALAPPDATA "com.kiwi.companion\models"
New-Item -ItemType Directory -Force $root | Out-Null

function Get-File($url, $dest) {
    if (Test-Path $dest) { Write-Host "have $(Split-Path $dest -Leaf)"; return }
    Write-Host "downloading $url"
    curl.exe -L --fail --retry 3 -o "$dest.part" $url
    if ($LASTEXITCODE -ne 0) { throw "download failed: $url" }
    Move-Item "$dest.part" $dest
}

function Get-Archive($url, $folder) {
    if (Test-Path (Join-Path $root $folder)) { Write-Host "have $folder"; return }
    $archive = Join-Path $root "$folder.tar.bz2"
    Get-File $url $archive
    Write-Host "extracting $folder"
    # Windows tar (bsdtar); Git for Windows ships a GNU tar that fails on these.
    & "$env:SystemRoot\System32\tar.exe" -xjf $archive -C $root
    if ($LASTEXITCODE -ne 0) { throw "extract failed: $archive" }
    Remove-Item $archive
}

# PDF text extraction for the reference library: Pdfium (about 3 MB).
# Pinned to the release pdfium-render's bindings were built against.
$pdfium = Join-Path $root "pdfium.dll"
if (-not (Test-Path $pdfium)) {
    $tgz = Join-Path $root "pdfium.tgz"
    Get-File "https://github.com/bblanchon/pdfium-binaries/releases/download/chromium/8125/pdfium-win-x64.tgz" $tgz
    $tmp = Join-Path $root "pdfium-tmp"
    New-Item -ItemType Directory -Force $tmp | Out-Null
    & "$env:SystemRoot\System32\tar.exe" -xzf $tgz -C $tmp
    if ($LASTEXITCODE -ne 0) { throw "extract failed: $tgz" }
    Move-Item (Join-Path $tmp "bin\pdfium.dll") $pdfium
    Remove-Item $tmp -Recurse -Force
    Remove-Item $tgz
} else { Write-Host "have pdfium.dll" }

Write-Host "MODELS READY in $root"
Get-ChildItem $root | Format-Table Name, Length
