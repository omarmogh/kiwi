# Puts the voice models and book library where Kiwi and Kiwi Dev look for them, and gives Kiwi Dev
# a copy of normal Kiwi's settings. Models are hard-linked into Kiwi Dev (no download, no extra disk).
# Run with both Kiwi and Kiwi Dev closed.
$r = "$env:APPDATA\com.kiwi.companion"; $rd = "$r.dev"
$l = "$env:LOCALAPPDATA\com.kiwi.companion"; $ld = "$l.dev"
$t = Join-Path $PSScriptRoot "..\src-tauri\target\kiwi-transfer"
New-Item -ItemType Directory -Force $rd, $ld, $l | Out-Null

# 1. Models and library from the transfer folder into normal Kiwi (same drive, so this is instant).
if (Test-Path "$t\models") {
  if (-not (Test-Path "$l\models")) { Move-Item "$t\models" "$l\models" }
  foreach ($f in 'library.db', 'library.db-wal', 'library.db-shm') {
    if (Test-Path "$t\$f") {
      if (Test-Path "$l\$f") { Move-Item "$l\$f" "$l\$f.old" -Force }
      Move-Item "$t\$f" "$l\$f"
    }
  }
}

# 2. Settings into Kiwi Dev (keeps Kiwi Dev's own pairing code so a paired phone stays paired).
Get-ChildItem $r | Where-Object { -not ($_.Name -eq 'phone.json' -and (Test-Path "$rd\phone.json")) } | ForEach-Object { Copy-Item $_.FullName $rd -Recurse -Force }

# 3. Library copy and model hard links into Kiwi Dev.
foreach ($f in 'library.db', 'library.db-wal', 'library.db-shm') { if (Test-Path "$l\$f") { Copy-Item "$l\$f" $ld -Force } }
Get-ChildItem "$l\models" -Recurse -File | ForEach-Object {
  $dest = $_.FullName.Replace($l, $ld)
  New-Item -ItemType Directory -Force (Split-Path $dest) | Out-Null
  if (-not (Test-Path $dest)) { New-Item -ItemType HardLink -Path $dest -Target $_.FullName | Out-Null }
}
"Kiwi models: " + (Get-ChildItem "$l\models" -Recurse -File).Count + " files. Kiwi Dev models: " + (Get-ChildItem "$ld\models" -Recurse -File).Count + " files."
