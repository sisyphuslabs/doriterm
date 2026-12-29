param(
  [Parameter(Mandatory = $true)][string]$Script,
  [ValidateSet("x64", "arm64")][string]$Arch
)
$ErrorActionPreference = "Stop"
$vswhere = "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer\vswhere.exe"
$installation = & $vswhere -latest -products * -property installationPath
if (!$installation) { throw "Install Visual Studio with the C++ desktop workload and Windows SDK." }
$vcvars = Join-Path $installation "VC\Auxiliary\Build\vcvarsall.bat"
# Use the x64 compiler host on both runners; arm64 runners can run it, and both images carry these tools.
$target = if ($Arch -eq "arm64") { "x64_arm64" } else { "x64" }
$run = [IO.Path]::ChangeExtension($Script, ".run.cmd")
Set-Content -LiteralPath $run -Encoding Oem -Value @(
  "@call `"$vcvars`" $target || exit /b 1",
  "@call `"$Script`""
)
& $run
if ($LASTEXITCODE -ne 0) { throw "The Visual Studio build failed ($LASTEXITCODE)." }
