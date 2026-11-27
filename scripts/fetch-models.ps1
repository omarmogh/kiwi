# Downloads Kiwi's offline voice models (about 0.72 GB; -Kokoro adds 0.33 GB) into
# %LOCALAPPDATA%\com.kiwi.companion\models. Free, open models; nothing is paid.
# Refuses to run on a metered connection unless -AllowMetered is passed.
param([switch]$AllowMetered, [switch]$Kokoro)
$ErrorActionPreference = "Stop"

# Network cost check: anything over 100 MB waits for an unmetered connection.
try {
    [void][Windows.Networking.Connectivity.NetworkInformation, Windows.Networking.Connectivity, ContentType = WindowsRuntime]
    $cost = [Windows.Networking.Connectivity.NetworkInformation]::GetInternetConnectionProfile().GetConnectionCost().NetworkCostType
    Write-Host "Network cost type: $cost"
    if ($cost -ne "Unrestricted" -and -not $AllowMetered) {
        Write-Host "This connection is metered. Re-run on unmetered Wi-Fi (or pass -AllowMetered)."
        exit 2
    }
} catch {
    Write-Host "Couldn't read the network cost ($_). Continuing."
}

$root = Join-Path $env:LOCALAPPDATA "com.kiwi.companion\models"
New-Item -ItemType Directory -Force $root | Out-Null
$base = "https://github.com/k2-fsa/sherpa-onnx/releases/download"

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

# Voice activity detection (2 MB)
Get-File "$base/asr-models/silero_vad.onnx" (Join-Path $root "silero_vad.onnx")
# Speech recognition: NVIDIA Parakeet TDT 0.6B v2, int8 (English)
Get-Archive "$base/asr-models/sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8.tar.bz2" "sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8"
# Speech synthesis: Supertonic (int8, 10 voices). ~6x faster than real time on an i5-1334U.
Get-Archive "$base/tts-models/sherpa-onnx-supertonic-tts-int8-2026-03-06.tar.bz2" "sherpa-onnx-supertonic-tts-int8-2026-03-06"
# Optional second voice: Kokoro v0.19 (English, 11 voices) + US English lexicon.
# Slower here (about real time), so only with -Kokoro. Its int8 build was slower still.
if ($Kokoro) {
    Get-Archive "$base/tts-models/kokoro-en-v0_19.tar.bz2" "kokoro-en-v0_19"
    Get-File "$base/tts-models/lexicon-en-us.txt" (Join-Path $root "lexicon-en-us.txt")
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

# Drop the sample WAVs that ship with the archives.
Get-ChildItem $root -Recurse -Directory -Filter test_wavs | Remove-Item -Recurse -Force
Write-Host "MODELS READY in $root"
Get-ChildItem $root | Format-Table Name, Length
