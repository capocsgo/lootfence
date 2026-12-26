# build-release.ps1 — stage + zip the customer build.
# Excludes: dev tools, user state, the license signing key, and the admin PWA
# (moderation is owner-only — it lives on the dev machine and the hub).
$root  = Split-Path -Parent $MyInvocation.MyCommand.Path
$stage = Join-Path $root 'release\stage'
$zip   = Join-Path $root 'release\lootfence.zip'

if (Test-Path $stage) { Remove-Item $stage -Recurse -Force }
New-Item -ItemType Directory -Force $stage | Out-Null

# top-level app files
'LOOTFENCE.bat','README.md','server.js','package.json','capture-game.ps1' |
  ForEach-Object { Copy-Item (Join-Path $root $_) $stage }

# runtime + native overlay — explicit files only (skips stray junk like 'nul')
Copy-Item (Join-Path $root 'runtime') (Join-Path $stage 'runtime') -Recurse
New-Item -ItemType Directory -Force (Join-Path $stage 'overlay') | Out-Null
'icon.ico','lootfence-overlay.exe','overlay.cs' |
  ForEach-Object { Copy-Item (Join-Path $root "overlay\$_") (Join-Path $stage 'overlay') }

# content DBs only — never user state (license.json, sessions, squads, users...)
New-Item -ItemType Directory -Force (Join-Path $stage 'data') | Out-Null
'gamedata.json','items.json','locations.json','errors.json' |
  ForEach-Object { Copy-Item (Join-Path $root "data\$_") (Join-Path $stage 'data') }

# app surface — minus the admin dashboard (admin.html/js/css/webmanifest/admin-sw.js)
Copy-Item (Join-Path $root 'public') (Join-Path $stage 'public') -Recurse
Get-ChildItem (Join-Path $stage 'public') -Filter 'admin*' -File | Remove-Item -Force

if (Test-Path $zip) { Remove-Item $zip -Force }
Compress-Archive -Path (Join-Path $stage '*') -DestinationPath $zip
'{0:N1} MB -> {1}' -f ((Get-Item $zip).Length / 1MB), $zip
