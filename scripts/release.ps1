<#
  Publishes a new Kiwiti version to GitHub Releases. Installed copies find it
  through latest.json and offer "Update and restart" in Settings.

    .\scripts\release.ps1 -Version 0.2.0 -Notes "Say 'Kiwiti' to interrupt him."
    .\scripts\release.ps1 -Notes "Fixes the toolbox crash." -Urgent

  Without -Version it bumps the last number (0.3.1 -> 0.3.2).
  -Urgent: installed copies (which check every 12 hours) open Settings on the
  update as soon as they see it, instead of just mentioning it.

  Builds locally and signs with the updater key in ~\.kiwi-release (never
  committed, never uploaded). Needs: gh signed in, Rust, Node.
#>
param(
  [string]$Version,
  [string]$Notes = "Bug fixes and improvements.",
  [switch]$Urgent
)
$ErrorActionPreference = "Stop"
$root = Split-Path $PSScriptRoot -Parent
Set-Location $root
$gh = (Get-Command gh -ErrorAction SilentlyContinue).Source
if (-not $gh) { $gh = "C:\Program Files\GitHub CLI\gh.exe" }

$key = Join-Path $HOME ".kiwi-release\updater.key"
if (-not (Test-Path $key)) { throw "Updater key not found at $key. Without it, installed copies can't verify updates." }

# 1. Version everywhere (tauri.conf.json, package.json, Cargo.toml).
# Written as UTF-8 without a BOM: Tauri can't parse a config that starts with one.
$utf8 = New-Object System.Text.UTF8Encoding $false
function Set-Version($path, $pattern, $with) {
  [IO.File]::WriteAllText($path, ([IO.File]::ReadAllText($path) -replace $pattern, $with), $utf8)
}
$conf = Join-Path $root "src-tauri\tauri.conf.json"
if (-not $Version) {
  $cur = [regex]::Match([IO.File]::ReadAllText($conf), '"version":\s*"(\d+)\.(\d+)\.(\d+)"')
  if (-not $cur.Success) { throw "Couldn't read the current version; pass -Version." }
  $Version = "$($cur.Groups[1].Value).$($cur.Groups[2].Value).$([int]$cur.Groups[3].Value + 1)"
  Write-Host "Releasing $Version"
}
if ($Urgent -and $Notes -notmatch '^\s*URGENT') { $Notes = "URGENT: $Notes" }
Set-Version $conf '(?m)^(\s*"version":\s*)"[^"]+"' "`$1`"$Version`""
$pkg = Join-Path $root "package.json"
Set-Version $pkg '(?m)^(\s*"version":\s*)"[^"]+"' "`$1`"$Version`""
$cargo = Join-Path $root "src-tauri\Cargo.toml"
Set-Version $cargo '(?m)^version\s*=\s*"[^"]+"' "version = `"$Version`""

# 2. Signed build.
$env:TAURI_SIGNING_PRIVATE_KEY = Get-Content $key -Raw
$env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = ""
npm run tauri build
if ($LASTEXITCODE) { throw "Build failed." }
Remove-Item Env:TAURI_SIGNING_PRIVATE_KEY

$nsis = Join-Path $root "src-tauri\target\release\bundle\nsis"
$exe = Get-ChildItem $nsis -Filter "*_${Version}_*-setup.exe" | Select-Object -First 1
if (-not $exe) { throw "No installer for $Version in $nsis." }
$sig = Get-Content "$($exe.FullName).sig" -Raw

# 3. latest.json for the in-app updater. GitHub turns spaces in asset names into dots.
$owner = & $gh api user --jq .login
$asset = $exe.Name -replace ' ', '.'
$out = Join-Path $root "release"
New-Item -ItemType Directory -Force $out | Out-Null
$latest = [ordered]@{
  version   = $Version
  notes     = $Notes
  pub_date  = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ")
  platforms = [ordered]@{
    "windows-x86_64" = [ordered]@{
      signature = $sig.Trim()
      url       = "https://github.com/$owner/kiwi/releases/download/v$Version/$asset"
    }
  }
}
$latestPath = Join-Path $out "latest.json"
[IO.File]::WriteAllText($latestPath, ($latest | ConvertTo-Json -Depth 5), $utf8)

# 4. Commit, tag, publish.
git add -A
git commit -m "Kiwiti $Version" -m $Notes
git push
& $gh release create "v$Version" $exe.FullName $latestPath --title "Kiwiti $Version" --notes $Notes
if ($LASTEXITCODE) { throw "Publishing the release failed." }
Write-Host "Published Kiwiti $Version. Installed copies will offer it within a day (or at once from Settings, Check for updates)."
