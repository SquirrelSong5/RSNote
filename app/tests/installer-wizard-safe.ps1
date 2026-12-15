param([Parameter(Mandatory)][string]$Wizard, [Parameter(Mandatory)][string]$Setup)
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted') { throw 'WPF preview requires a disposable GitHub-hosted runner. Not run.' }
# No installation, registry writes, shortcuts, PATH changes, or user process shutdown.
$root = Join-Path $PSScriptRoot '../test-output'
$work = Join-Path $root ('wizard-safe-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $work | Out-Null
$Wizard = (Resolve-Path $Wizard).Path
$Setup = (Resolve-Path $Setup).Path
function Run([string]$exe, [string]$arguments) {
  $p = Start-Process -FilePath $exe -ArgumentList $arguments -PassThru -WindowStyle Hidden
  if (!$p.WaitForExit(30000)) { throw 'Test process timed out; no process was killed.' }
  return $p.ExitCode
}
if ((Run $Wizard ('--check "' + $work + '"')) -ne 0) { throw 'Empty target rejected' }
$source = @'
using System;
using System.Windows.Forms;
class Fixture {
 [STAThread] static void Main() {
  var form = new Form(); form.Text = "RSNote installer test fixture";
  var timer = new Timer(); timer.Interval = 12000;
  timer.Tick += (s,e) => form.Close(); timer.Start(); Application.Run(form);
 }
}
'@
$source | Set-Content -Encoding UTF8 (Join-Path $work 'Fixture.cs')
$csc = Join-Path $env:WINDIR 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
& $csc /nologo /target:winexe /reference:System.Windows.Forms.dll ('/out:' + (Join-Path $work 'RSNote.exe')) (Join-Path $work 'Fixture.cs')
if ($LASTEXITCODE -ne 0) { throw 'Fixture compilation failed' }
$fixture = Start-Process -FilePath (Join-Path $work 'RSNote.exe') -PassThru -WindowStyle Hidden
try {
  Start-Sleep -Milliseconds 800
  if ((Run $Wizard ('--check "' + $work + '"')) -ne 32) { throw 'Running target was not blocked' }
  if ($fixture.HasExited) { throw 'Guard closed the target process' }
  # Existing-looking fixture passes the package marker check, but must never be overwritten.
  New-Item -ItemType Directory -Path (Join-Path $work 'resources/app/native') -Force | Out-Null
  'fixture' | Set-Content (Join-Path $work 'resources/app/native/main.js')
  $before = (Get-FileHash (Join-Path $work 'RSNote.exe')).Hash
  $exit = Run $Setup ('/S /D=' + $work)
  if ($exit -ne 32) { throw "Silent install did not return running-process code 32 (got $exit)" }
  if ((Get-FileHash (Join-Path $work 'RSNote.exe')).Hash -ne $before) { throw 'Running executable overwritten' }
  if (Test-Path (Join-Path $work 'Uninstall.exe')) { throw 'Unexpected installation' }
  if ($fixture.HasExited) { throw 'Silent install closed the target process' }
} finally {
  # Fixture exits by its own timer, even on assertion failure.
  [void]$fixture.WaitForExit(20000)
}
if ((Run $Wizard ('--check "' + $work + '"')) -ne 0) { throw 'Exited target still blocked' }
$shot = Join-Path $work 'preview.png'
if ((Run $Wizard ('"unused.exe" "' + $work + '" "TEST" --preview "' + $shot + '"')) -ne 0 -or !(Test-Path $shot)) { throw 'Preview failed' }
"PASS: empty target, running target, no forced shutdown, silent rejection, unchanged fixture, exited target, WPF preview. Evidence: $work"
