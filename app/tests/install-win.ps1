$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted') { throw 'Disposable runners only' }
$setup = (Get-Item 'release/RSNote-Setup-*.exe').FullName
$dir = Join-Path $env:RUNNER_TEMP 'RSNote install'
$desk = Join-Path ([Environment]::GetFolderPath('DesktopDirectory')) 'RSNote.lnk'
$menu = Join-Path ([Environment]::GetFolderPath('Programs')) 'RSNote.lnk'
$oldPath = [Environment]::GetEnvironmentVariable('Path','User')
function Invoke-Setup([string]$Path, [string]$Arguments) {
  $proc = Start-Process -FilePath $Path -ArgumentList $Arguments -Wait -PassThru -WindowStyle Hidden
  if ($proc.ExitCode -ne 0) { throw "Installer exit code $($proc.ExitCode)" }
}
Invoke-Setup $setup "/S /D=$dir"
$system = New-Object -ComObject WScript.Shell
foreach ($item in @($desk,$menu)) {
  if (!(Test-Path -LiteralPath $item) -or $system.CreateShortcut($item).TargetPath -ne "$dir\RSNote.exe") { throw "Invalid shortcut $item" }
}
$env:Path += ';' + [Environment]::GetEnvironmentVariable('Path','User')
if ((Get-Command rsnote).Source -ne "$dir\bin\rsnote.exe") { throw 'PATH registration failed' }
rsnote doctor --json
if ($LASTEXITCODE -ne 0) { throw 'CLI failed' }
$env:RSNOTE_DIST = $dir
node tests/public.js
if ($LASTEXITCODE -ne 0) { throw 'Client QA failed' }
node tests/sync.js
if ($LASTEXITCODE -ne 0) { throw 'Sync QA failed' }
# Exercise the updater switch and verify the editor relaunches in the same directory.
$setupProcess = Start-Process -FilePath $setup -ArgumentList '/S /UPDATE=99999999' -PassThru -WindowStyle Hidden
if (!$setupProcess.WaitForExit(120000) -or $setupProcess.ExitCode -ne 0) { throw 'Update failed' }
for ($i=0; $i -lt 60; $i++) {
  $editor = Get-Process -Name RSNote -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq "$dir\RSNote.exe" -and $_.MainWindowHandle -ne 0 } | Select-Object -First 1
  if ($editor) { break }
  Start-Sleep -Seconds 1
}
if (!$editor) { throw 'Update did not relaunch editor' }
# A silent installer must fail before replacing a running editor.
$before = (Get-FileHash "$dir\RSNote.exe").Hash
$blocked = Start-Process -FilePath $setup -ArgumentList "/S /D=$dir" -PassThru -WindowStyle Hidden
if (!$blocked.WaitForExit(30000) -or $blocked.ExitCode -ne 32) { throw 'Running editor was not blocked' }
if ($editor.HasExited -or (Get-FileHash "$dir\RSNote.exe").Hash -ne $before) { throw 'Running editor was changed' }
Start-Sleep -Seconds 2
if (!$editor.CloseMainWindow() -or !$editor.WaitForExit(30000)) { throw 'Could not close updated editor' }
'Automatic update and relaunch OK'
Invoke-Setup $setup "/S /DESKTOP=no /D=$dir"
if (Test-Path -LiteralPath $desk) { throw 'Desktop opt-out ignored' }
Invoke-Setup $setup "/S /DESKTOP=yes /D=$dir"
if (!(Test-Path -LiteralPath $desk)) { throw 'Desktop opt-in ignored' }
Set-Content -LiteralPath $desk -Value 'preserve' -NoNewline
Invoke-Setup $setup "/S /D=$dir"
if ((Get-Content -LiteralPath $desk -Raw) -ne 'preserve') { throw 'Overwrote user shortcut' }
Invoke-Setup "$dir\Uninstall.exe" '/S'
if ((Get-Content -LiteralPath $desk -Raw) -ne 'preserve') { throw 'Removed user shortcut' }
if ((Test-Path -LiteralPath $menu) -or (Test-Path -LiteralPath "$dir\RSNote.exe")) { throw 'Incomplete uninstall' }
if ([Environment]::GetEnvironmentVariable('Path','User') -ne $oldPath) { throw 'PATH changed on uninstall' }
'Windows shortcuts, PATH, launch, project QA, upgrade and uninstall OK'
