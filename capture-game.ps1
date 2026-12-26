# Capture the ROB RUN game window to a PNG.
# Window selection is strict: exact "ROB RUN" title first, then process name —
# never a fuzzy 'rob' match (that was grabbing Roblox / browser tabs).
# PrintWindow captures the window's own surface so overlapping windows don't
# pollute the frame; falls back to a screen-region grab if it renders black.
param([string]$Out = "$PSScriptRoot\data\scan.png")

Add-Type -AssemblyName System.Drawing
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class Win32 {
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr dc, uint flags);
  public struct RECT { public int Left, Top, Right, Bottom; }
}
"@

$proc = Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -eq 'ROB RUN' } | Select-Object -First 1
if (-not $proc) {
  $proc = Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and $_.ProcessName -match 'rob[ _]?run' } | Select-Object -First 1
}
if (-not $proc) { Write-Error "ROB RUN window not found"; exit 1 }

$r = New-Object Win32+RECT
[Win32]::GetWindowRect($proc.MainWindowHandle, [ref]$r) | Out-Null
$w = $r.Right - $r.Left; $h = $r.Bottom - $r.Top
if ($w -lt 200 -or $h -lt 150) { Write-Error "window too small ($w x $h)"; exit 1 }

# try PrintWindow first — window's own surface, immune to overlap
$bmp = New-Object System.Drawing.Bitmap $w, $h
$g = [System.Drawing.Graphics]::FromImage($bmp); $g.Clear([System.Drawing.Color]::Black)
$dc = $g.GetHdc(); $ok = [Win32]::PrintWindow($proc.MainWindowHandle, $dc, 2); $g.ReleaseHdc($dc); $g.Dispose()

# if it came out black, fall back to a screen-region grab — sample a spread,
# a dark game frame is legitimately near-black at any single point
$black = 0; $samples = 0
foreach ($fx in 0.2, 0.4, 0.5, 0.6, 0.8) { foreach ($fy in 0.2, 0.5, 0.8) {
  $px = $bmp.GetPixel([int]($w * $fx), [int]($h * $fy))
  $samples++
  if ($px.R -lt 8 -and $px.G -lt 8 -and $px.B -lt 8) { $black++ }
}}
if (-not $ok -or $black -eq $samples) {
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.CopyFromScreen($r.Left, $r.Top, 0, 0, $bmp.Size)
  $g.Dispose()
}

$bmp.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png)
$bmp.Dispose()
Write-Output "$Out $($w)x$h via $($proc.ProcessName)"
