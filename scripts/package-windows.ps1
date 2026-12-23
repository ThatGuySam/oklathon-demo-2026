# Builds the standalone Windows app with FFmpeg inside, tests it and compresses it. Nothing is uploaded.
# Runs on Windows 10 or 11 x64 with a graphics card, in Windows PowerShell 5.1 or PowerShell 7. It first lists all that
# is missing. Set UE_ROOT if Unreal Engine 5.9 is not in its usual folder. The test opens the app twice, unless nobody
# is signed in at the screen. It also turns on every connected webcam twice, for some seconds, and saves no picture.
# Words after the script name go to Unreal's build command.
# Start: powershell -ExecutionPolicy RemoteSigned -File scripts\package-windows.ps1
# Output: Saved/Release/<version>/StarSpace-<version>-windows-x64.zip and SHA256SUMS
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $false # Run checks exit codes, the same way in both PowerShells
$words = $args
$root = Split-Path -Parent $PSScriptRoot

# PowerShell 5.1 goes on when a program fails.
function Run([string] $Program, [string[]] $Arguments) {
  & $Program $Arguments
  if ($LASTEXITCODE -ne 0) { throw "$(Split-Path -Leaf $Program) failed with exit code $LASTEXITCODE" }
}

function VersionOf([string] $File) {
  $info = (Get-Item -LiteralPath $File).VersionInfo
  [version] "$($info.ProductMajorPart).$($info.ProductMinorPart).$($info.ProductBuildPart)"
}

function TestNative([string] $Folder) {
  Run $cmake @('-S', "$root\tests", '-B', "$stage\native", '-T', 'version=14.50', "-DTOOLS=$($Folder.Replace('\', '/'))")
  Run $cmake @('--build', "$stage\native", '--config', 'Release')
  Run "$(Split-Path -Parent $cmake)\ctest.exe" @('--test-dir', "$stage\native", '-C', 'Release', '--no-tests=error', '--output-on-failure')
}

$missing = @()
$engine = "$env:ProgramFiles\Epic Games\UE_5.9"
if ($env:UE_ROOT) { $engine = $env:UE_ROOT.TrimEnd('\', '/') }
$uat = "$engine\Engine\Build\BatchFiles\RunUAT.bat"
$python = Get-Item "$engine\Engine\Binaries\ThirdParty\Python3\*\Win64\python.exe" -ErrorAction SilentlyContinue | Select-Object -Last 1
if (-not (Test-Path -LiteralPath $uat) -or -not $python) {
  $missing += "Unreal Engine 5.9 in $engine, or UE_ROOT with its folder"
}
if (-not (Test-Path 'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Microsoft SDKs\NETFXSDK\4*')) {
  $missing += 'Visual Studio component: .NET Framework 4.8 SDK'
}

$studio = $null
$vswhere = "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer\vswhere.exe"
if (Test-Path -LiteralPath $vswhere) {
  $studio = Run $vswhere @('-latest', '-products', '*', '-requires',
    'Microsoft.VisualStudio.Component.VC.14.50.18.0.x86.x64', '-property', 'installationPath')
}
if (-not $studio) {
  $missing += 'Visual Studio 2026 with the component: MSVC Build Tools v14.50 for x64/x86'
} else {
  $cmake = "$studio\Common7\IDE\CommonExtensions\Microsoft\CMake\CMake\bin\cmake.exe"
  if (-not (Test-Path -LiteralPath $cmake)) { $missing += 'Visual Studio component: C++ CMake tools for Windows' }
  # Unreal bans older 14.50 compilers and passes over them without a word.
  $msvc = "$studio\VC\Tools\MSVC\14.50.*\bin\Hostx64\x64"
  $compiler = Get-Item "$msvc\cl.exe" | Sort-Object { VersionOf $_.FullName } | Select-Object -Last 1
  if (-not $compiler -or (VersionOf $compiler.FullName) -lt [version] '14.50.35723') {
    $missing += 'an update of Visual Studio: Unreal needs the C++ tools 14.50.35723 or newer'
  }
  # Unreal's starter wants these files at 14.50.35719 or newer. Newer ones also run older programs.
  $runtime = Get-Item "$studio\VC\Redist\MSVC\14.*\x64\Microsoft.VC*.CRT\vcruntime140_1.dll" |
    Where-Object { (VersionOf $_.FullName) -ge [version] '14.50.35719' } |
    Sort-Object { VersionOf $_.FullName } | Select-Object -First 1
  if (-not $runtime) { $missing += 'Visual Studio component: Visual C++ v14 Redistributable Update' }
}

# "bash" alone can start Linux inside Windows, so take the one that belongs to Git.
$bash = $null
if (Get-Command git.exe -ErrorAction SilentlyContinue) {
  $bash = [IO.Path]::GetFullPath("$(Run git.exe @('--exec-path'))/../../../bin/bash.exe")
}
if (-not $bash -or -not (Test-Path -LiteralPath $bash)) { $missing += 'Git for Windows' }
if ($missing) { throw "This PC still needs:`n- $($missing -join "`n- ")" }

$line = Select-String -LiteralPath "$root\Config\DefaultGame.ini" -Pattern '^ProjectVersion=(\S+)' | Select-Object -First 1
if (-not $line) { throw 'Set ProjectVersion in Config/DefaultGame.ini' }
$version = $line.Matches[0].Groups[1].Value
$name = "StarSpace-$version-windows-x64"
$out = "$root\Saved\Release\$version"
$stage = "$root\Saved\Release\stage"
$package = "$stage\StarSpace" # what the archive holds
$app = "$package\StarSpace" # Unreal's folder for the project
$tools = "$app\Binaries\ThirdParty\FFmpeg\Win64"

foreach ($old in $stage, "$out\$name.zip", "$out\SHA256SUMS") {
  if (Test-Path -LiteralPath $old) { Remove-Item -LiteralPath $old -Recurse -Force }
}
New-Item -ItemType Directory -Force $stage, $out | Out-Null
Run $bash @("$root\scripts\ffmpeg\fetch.sh".Replace('\', '/'), 'windows')
# Once before the long Unreal build, so a fault shows early, and again below with the FFmpeg inside the package.
TestNative "$root\Binaries\ThirdParty\FFmpeg\Win64"

Run $uat (@('BuildCookRun', "-project=$root\StarSpace.uproject", '-target=StarSpace',
    '-platform=Win64', '-clientconfig=Shipping',
    '-build', '-cook', '-stage', '-pak', '-package', '-archive', "-archivedirectory=$stage\unreal",
    '-prereqs', '-nodebuginfo', '-utf8output', '-unattended', '-nop4') + $words)

if (-not (Test-Path -LiteralPath "$stage\unreal\Windows\StarSpace.exe")) { throw "Unreal finished without an app in $stage\unreal" }
Move-Item -LiteralPath "$stage\unreal\Windows" -Destination $package
Remove-Item "$package\Manifest_*.txt" # Unreal's own list of what it copied

New-Item -ItemType Directory -Force (Split-Path -Parent $tools), "$package\Licenses" | Out-Null
Copy-Item -LiteralPath "$root\Binaries\ThirdParty\FFmpeg\Win64" -Destination $tools -Recurse
Copy-Item -LiteralPath "$engine\Engine\Source\ThirdParty\Licenses" -Destination "$package\Licenses\Unreal" -Recurse
Get-ChildItem -LiteralPath "$package\Licenses\Unreal" -Recurse -Filter *.tps | Remove-Item -Force
Copy-Item -LiteralPath "$root\Packaging\LICENSE.txt" -Destination $package
# With Microsoft's C++ files beside the program, nobody has to install them.
Copy-Item "$($runtime.DirectoryName)\*.dll" -Destination "$app\Binaries\Win64"

# Check the finished package, because a mistake here only shows on someone else's computer.
Run $python.FullName @("$root\scripts\check-package.py", $package, $HOME, $root)
# Every Windows has the libraries in System32, except Microsoft's C++ files, which an installer put there.
$programs = "$package\StarSpace.exe", "$app\Binaries\Win64\StarSpace-Win64-Shipping.exe", "$tools\ffmpeg.exe", "$tools\ffprobe.exe"
foreach ($program in $programs) {
  $libraries = Run "$($compiler.DirectoryName)\dumpbin.exe" @('/nologo', '/dependents', $program) |
    ForEach-Object { if ($_ -match '^\s+(\S+\.dll)\s*$') { $Matches[1] } }
  if (-not $libraries) { throw "dumpbin found no libraries in $program" }
  foreach ($library in $libraries) {
    if ($library -match '^(api|ext)-ms-') { continue } # names for parts of Windows, not files
    if (Get-ChildItem -LiteralPath $package -Recurse -Filter $library) { continue }
    if ($library -notmatch '^(msvcp|vcruntime|concrt|vccorlib|vcomp)' -and (Test-Path -LiteralPath "$env:SystemRoot\System32\$library")) { continue }
    throw "$(Split-Path -Leaf $program) needs $library, which other computers may not have"
  }
}
TestNative $tools

# Programs that a remote login starts cannot open a window. Then the app draws without one.
$screen = ''
if ((Get-Process -Id $PID).SessionId -eq 0) { $screen = ' -RenderOffScreen -ResX=1600 -ResY=900' }
foreach ($directx in 'dx12', 'dx11') {
  $smoke = "$stage\smoke-$directx"
  # One text, because Unreal wants the quotes after the equals sign, and Windows reads \" as a quote inside a name.
  $options = "-StarSmoke -$directx -unattended$screen -UserDir=`"$($smoke.Replace('\', '/'))/`""
  $run = Start-Process -FilePath "$package\StarSpace.exe" -ArgumentList $options -Wait -PassThru
  if ($run.ExitCode -ne 0) { throw "the $directx smoke test failed with exit code $($run.ExitCode). See $smoke" }
  $report = Get-ChildItem -LiteralPath $smoke -Recurse -Filter result.txt | Select-Object -First 1
  if (-not $report) { throw "the $directx smoke test ended without a report" }
  if ((Get-Content -LiteralPath $report.FullName -TotalCount 1) -ne 'PASS') { throw "the $directx smoke test failed: $($report.FullName)" }
  # Without H.264 the app still records and passes, but some browsers cannot play those files.
  # The app chooses again for every recording, so look at each one.
  $recordings = @(Get-ChildItem -LiteralPath $smoke -Recurse -Filter *.mp4)
  if ($recordings.Count -eq 0) { throw "the $directx smoke test left no recording" }
  foreach ($recording in $recordings) {
    $codec = Run "$tools\ffprobe.exe" @('-v', 'error', '-show_entries', 'stream=codec_name', '-of', 'csv=p=0', $recording.FullName)
    if ("$codec" -ne 'h264') { throw "the app recorded $codec instead of h264: $($recording.FullName)" }
  }
  Write-Output "Smoke test with $directx passed: $($report.FullName)"
}
if ($screen) { Write-Warning 'The smoke tests ran without a window. Start the app once at the screen.' }

# Windows' own tar. PowerShell 5.1 writes zip files that other systems cannot unpack into folders.
Run "$env:SystemRoot\System32\tar.exe" @('-a', '-cf', "$out\$name.zip", '-C', $stage, 'StarSpace')
$hash = (Get-FileHash -LiteralPath "$out\$name.zip" -Algorithm SHA256).Hash.ToLower()
[IO.File]::WriteAllText("$out\SHA256SUMS", "$hash  $name.zip`n")
Write-Output "$hash  $out\$name.zip"
