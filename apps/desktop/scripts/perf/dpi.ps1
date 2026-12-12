# Sets the primary display's scale to -Percent for the Windows baseline (#3459 W1) and reports what Windows then
# says, so the probe knows whether the scale is real or must be forced with --force-device-scale-factor.
# First the display is made 1920x1080 where the runner allows it (Set-DisplayResolution exists on Server images),
# then the scale is set the way the Settings app does it: SPI_SETLOGICALDPIOVERRIDE with an index relative to the
# recommended scale. A fresh per-monitor-aware process reads the effective DPI back. Writes one JSON line to -Out.
param([int]$Percent = 100, [string]$Out = "dpi.json")
$ErrorActionPreference = "Continue"

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class W1Dpi {
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X; public int Y; }
  [DllImport("user32.dll")] public static extern bool SystemParametersInfo(uint action, uint param, ref int value, uint ini);
  [DllImport("user32.dll", EntryPoint = "SystemParametersInfo")] public static extern bool SystemParametersInfoSet(uint action, int param, IntPtr value, uint ini);
  [DllImport("user32.dll")] public static extern IntPtr SetProcessDpiAwarenessContext(IntPtr value);
  [DllImport("user32.dll")] public static extern IntPtr MonitorFromPoint(POINT point, uint flags);
  [DllImport("shcore.dll")] public static extern int GetDpiForMonitor(IntPtr monitor, int kind, out uint x, out uint y);
  [DllImport("user32.dll")] public static extern int GetSystemMetrics(int index);
}
"@

$resolution = "unchanged"
if (Get-Command Set-DisplayResolution -ErrorAction SilentlyContinue) {
  try { Set-DisplayResolution -Width 1920 -Height 1080 -Force -ErrorAction Stop; $resolution = "set 1920x1080" }
  catch { $resolution = "refused: $($_.Exception.Message)" }
}

$read = @'
Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public static class R { [StructLayout(LayoutKind.Sequential)] public struct P { public int X; public int Y; } [DllImport("user32.dll")] public static extern IntPtr SetProcessDpiAwarenessContext(IntPtr v); [DllImport("user32.dll")] public static extern IntPtr MonitorFromPoint(P p, uint f); [DllImport("shcore.dll")] public static extern int GetDpiForMonitor(IntPtr m, int k, out uint x, out uint y); [DllImport("user32.dll")] public static extern int GetSystemMetrics(int i); }'
[void][R]::SetProcessDpiAwarenessContext([IntPtr](-4))
$x = 0; $y = 0
[void][R]::GetDpiForMonitor([R]::MonitorFromPoint((New-Object R+P), 1), 0, [ref]$x, [ref]$y)
"$x $([R]::GetSystemMetrics(0))x$([R]::GetSystemMetrics(1))"
'@
# Encoded, not -Command: argv quoting strips the helper's double quotes and it fails to parse.
$encoded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($read))
function Read-Effective { (powershell.exe -NoProfile -EncodedCommand $encoded | Select-Object -Last 1).Trim().Split(" ") }

# The Settings app's scale steps. The override is an index relative to the recommended scale. SPI_GETLOGICALDPIOVERRIDE
# answers 0 again after a set (measured on windows-2025), so the recommended index is worked out once, on the first
# call, before anything was changed (today's index less the offset then), and kept for every later call.
$steps = @(100, 125, 150, 175, 200, 225, 250, 300, 350, 400, 450, 500)
$target = [Array]::IndexOf($steps, $Percent)
if ($target -lt 0) { throw "no Windows scale step of $Percent%" }
$current = 0
[void][W1Dpi]::SystemParametersInfo(0x009E, 0, [ref]$current, 1)
$before = Read-Effective
$kept = Join-Path $env:TEMP "w1-dpi-recommended.txt"
$recommended = $null; $relative = $null; $set = $false
if (Test-Path $kept) {
  $recommended = [int](Get-Content $kept)
} else {
  $currentIndex = [Array]::IndexOf($steps, [int][Math]::Round([int]$before[0] * 100 / 96))
  # A scale between the steps (a custom one) has no index: nothing is set, and the probe forces the scale instead.
  if ($currentIndex -ge 0) {
    $recommended = $currentIndex - $current
    Set-Content -Path $kept -Value $recommended
  }
}
if ($null -ne $recommended) {
  $relative = $target - $recommended
  $set = [W1Dpi]::SystemParametersInfoSet(0x009F, $relative, [IntPtr]::Zero, 1)
  Start-Sleep -Seconds 2
}

$answer = Read-Effective
$effective = [int]$answer[0]
$applied = $effective -eq [int](96 * $Percent / 100)
# A scale Windows refuses (a small display caps it, 1024x768 at 125%) is forced in the app instead, and a forced factor
# multiplies the system's: so the system goes back to 100% first, and the app's factor is the whole scale.
$systemAfter = $effective
if (-not $applied -and $null -ne $recommended) {
  [void][W1Dpi]::SystemParametersInfoSet(0x009F, (0 - $recommended), [IntPtr]::Zero, 1)
  Start-Sleep -Seconds 2
  $systemAfter = [int](Read-Effective)[0]
}

$result = [ordered]@{
  percent = $Percent
  resolution = $resolution
  screenPhysical = $answer[1]
  dpiBefore = [int]$before[0]
  currentOffset = $current
  recommendedIndex = $recommended
  relative = $relative
  setCall = $set
  effectiveDpi = $effective
  applied = $applied
  systemAfter = $systemAfter
  force = (-not $applied)
}
$json = $result | ConvertTo-Json -Compress
[IO.File]::WriteAllText($Out, $json)
Write-Output $json
