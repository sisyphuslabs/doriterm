param()
$dll = Join-Path $PSScriptRoot 'mouse.dll'
if (-not (Test-Path $dll)) { Add-Type -OutputAssembly $dll -OutputType Library -TypeDefinition @'
using System; using System.Text; using System.Collections.Generic; using System.Runtime.InteropServices;
public static class M {
  [StructLayout(LayoutKind.Sequential)] public struct P { public int X; public int Y; }
  [StructLayout(LayoutKind.Sequential)] public struct R { public int L; public int T; public int Rt; public int B; }
  [StructLayout(LayoutKind.Sequential)] public struct MI { public int dx; public int dy; public uint data; public uint flags; public uint time; public IntPtr extra; }
  [StructLayout(LayoutKind.Sequential)] public struct IN { public uint type; public MI mi; }
  public delegate bool E(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern void keybd_event(byte k, byte s, uint f, UIntPtr e);
  [DllImport("user32.dll", SetLastError = true)] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out P p);
  [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(P p);
  [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr h, uint f);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr a, int x, int y, int w, int t, uint f);
  [DllImport("user32.dll")] public static extern bool EnumWindows(E e, IntPtr l);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint p);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr h, out R r);
  [DllImport("user32.dll")] public static extern bool ClientToScreen(IntPtr h, ref P p);
  [DllImport("user32.dll", SetLastError = true)] public static extern uint SendInput(uint n, IN[] i, int s);
  public static string Name(IntPtr h) { var t = new StringBuilder(80); var c = new StringBuilder(80); uint p; GetWindowText(h, t, 80); GetClassName(h, c, 80); GetWindowThreadProcessId(h, out p); return "'" + t + "' " + c + " pid " + p; }
  public static IntPtr Find(HashSet<uint> ids) { IntPtr f = IntPtr.Zero; int best = 0; EnumWindows((h, l) => { uint p; GetWindowThreadProcessId(h, out p); R r; if (ids.Contains(p) && IsWindowVisible(h) && GetClientRect(h, out r) && r.Rt * r.B > best) { best = r.Rt * r.B; f = h; } return true; }, IntPtr.Zero); return f; }
  public static uint Send(uint flags, int dx) { var i = new IN[1]; i[0].type = 0; i[0].mi.flags = flags; i[0].mi.dx = dx; return SendInput(1, i, Marshal.SizeOf(typeof(IN))); }
}
'@ }
[void][Reflection.Assembly]::LoadFrom($dll); [void][M]::SetProcessDPIAware()
function Act([string]$do, [int]$x, [int]$y, [string]$pids, [string]$shot) {
if ($do -eq 'clear') {
  # A fresh Windows shows its own setup page ("Microsoft account") over every program; a person closes it before working.
  New-Item -Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\UserProfileEngagement' -Force | Out-Null; Set-ItemProperty -Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\UserProfileEngagement' -Name ScoobeSystemSettingEnabled -Value 0 -Type DWord
  $q = New-Object M+P; $q.X = 458; $q.Y = 463
  for ($k = 0; $k -lt 12; $k++) {
    $top = [M]::GetAncestor([M]::WindowFromPoint($q), 2); [uint32]$owner = 0; [void][M]::GetWindowThreadProcessId($top, [ref]$owner); $name = (Get-Process -Id $owner -ErrorAction SilentlyContinue).ProcessName
    "try $k under the point: $([M]::Name($top)) process $name | front $([M]::Name([M]::GetForegroundWindow()))"
    if ($name -notin @('WWAHost', 'CloudExperienceHostBroker', 'UserOOBEBroker', 'WebExperienceHostApp', 'SystemSettings', 'StartMenuExperienceHost', 'SearchHost', 'SearchApp', 'ShellExperienceHost')) { break }
    foreach ($n in 'UserOOBEBroker', 'CloudExperienceHostBroker', 'WebExperienceHostApp', 'WWAHost', 'StartMenuExperienceHost', 'SearchHost', 'SearchApp') { Get-Process -Name $n -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue }; Start-Sleep -Milliseconds 1500
  }
  return
}
$ids = New-Object 'System.Collections.Generic.HashSet[uint32]'; foreach ($i in $pids.Split(',')) { [void]$ids.Add([uint32]$i) }; $h = [M]::Find($ids)
if ($do -eq 'front') { foreach ($p in Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and -not $ids.Contains([uint32]$_.Id) }) { [void][M]::ShowWindow($p.MainWindowHandle, 6) }; [M]::keybd_event(0x12, 0, 0, [UIntPtr]::Zero); [M]::keybd_event(0x12, 0, 2, [UIntPtr]::Zero); [void][M]::ShowWindow($h, 9); [void][M]::SetWindowPos($h, [IntPtr](-1), 0, 0, 0, 0, 3); [void][M]::SetForegroundWindow($h); $r = New-Object M+R; [void][M]::GetClientRect($h, [ref]$r); $p = New-Object M+P; [void][M]::ClientToScreen($h, [ref]$p); "CLIENT $($p.X) $($p.Y) $($r.Rt) $($r.B) | app window $([M]::Name($h)) | front $([M]::Name([M]::GetForegroundWindow()))"; return }
$ok = [M]::SetCursorPos($x, $y); Start-Sleep -Milliseconds 120; $a = [M]::Send(1, 1); Start-Sleep -Milliseconds 60; $b = [M]::Send(1, -1); Start-Sleep -Milliseconds 120; $n = 0
if ($do -eq 'click') { $n = [M]::Send(2, 0); Start-Sleep -Milliseconds 90; $n += [M]::Send(4, 0) }
$c = New-Object M+P; [void][M]::GetCursorPos([ref]$c); $w = [M]::GetAncestor([M]::WindowFromPoint($c), 2); "cursor set $ok, now at $($c.X),$($c.Y), moves accepted $($a + $b), presses accepted $n, window under it $([M]::Name($w))"
if ($shot) { Add-Type -AssemblyName System.Drawing, System.Windows.Forms; $s = [Windows.Forms.Screen]::PrimaryScreen.Bounds; $g = New-Object Drawing.Bitmap $s.Width, $s.Height; [Drawing.Graphics]::FromImage($g).CopyFromScreen(0, 0, 0, 0, $g.Size); $g.Save($shot) }
}
while ($null -ne ($line = [Console]::In.ReadLine())) { $a = $line | ConvertFrom-Json; try { Act $a.do $a.x $a.y $a.pids $a.shot | ForEach-Object { [Console]::Out.WriteLine($_) } } catch { [Console]::Out.WriteLine("ERROR $_") }; [Console]::Out.WriteLine('DONE'); [Console]::Out.Flush() }
