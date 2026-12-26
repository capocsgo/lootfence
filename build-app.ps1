# build-app.ps1 — package LOOTFENCE as a lightweight single Windows app.
# Produces lite\ — one 200KB LOOTFENCE.exe (WebView2 shell, no consoles),
# hidden node server, bundled overlay. No Electron, no runtime installs.
# User state lives in %LOCALAPPDATA%\LOOTFENCE — survives reinstalls.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $root
$csc  = 'C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe'

# 1. compile the shell (needs WebView2 net462 refs in launcher\lib — see README note)
& $csc /target:winexe /out:launcher\LOOTFENCE.exe /win32icon:overlay\icon.ico `
  /r:System.dll,System.Drawing.dll,System.Windows.Forms.dll,System.Net.Http.dll,`
  launcher\lib\Microsoft.Web.WebView2.Core.dll,launcher\lib\Microsoft.Web.WebView2.WinForms.dll `
  launcher\Launcher.cs
if ($LASTEXITCODE -ne 0) { throw "compile failed" }

# 2. stage the app folder
$lite = Join-Path $root 'lite'
if (Test-Path $lite) { Remove-Item $lite -Recurse -Force }
New-Item -ItemType Directory -Force (Join-Path $lite 'overlay'), (Join-Path $lite 'runtime'), (Join-Path $lite 'data') | Out-Null
Copy-Item launcher\LOOTFENCE.exe, launcher\lib\WebView2Loader.dll, `
  launcher\lib\Microsoft.Web.WebView2.Core.dll, launcher\lib\Microsoft.Web.WebView2.WinForms.dll $lite
Copy-Item server.js, capture-game.ps1 $lite
Copy-Item public $lite -Recurse
Get-ChildItem (Join-Path $lite 'public') -Filter 'admin*' -File | Remove-Item -Force
'gamedata.json','items.json','locations.json','errors.json' |
  ForEach-Object { Copy-Item (Join-Path $root "data\$_") (Join-Path $lite 'data') }
Copy-Item runtime\node.exe (Join-Path $lite 'runtime')
Copy-Item overlay\lootfence-overlay.exe, overlay\icon.ico (Join-Path $lite 'overlay')

Write-Output "built: $lite\LOOTFENCE.exe"
