param(
  [Parameter(Mandatory)][ValidateSet('add','remove')][string]$Action,
  [Parameter(Mandatory)][string]$Bin,
  [ValidateSet('yes','no')][string]$DesktopLink='no',
  [string]$Version
)
$ErrorActionPreference = 'Stop'
$directory = Split-Path -LiteralPath $Bin
$exe = Join-Path $directory 'RSNote.exe'
$shell = New-Object -ComObject WScript.Shell
function Sync-RSNoteLink([string]$Folder, [bool]$Wanted) {
  if (!$Folder -or !(Test-Path -LiteralPath $Folder -PathType Container)) { return }
  $path = Join-Path $Folder 'RSNote.lnk'
  $exists = Test-Path -LiteralPath $path
  if (!$exists -and !$Wanted) { return }
  try {
    if ($exists -and ((Get-Item -LiteralPath $path -Force).Attributes -band [IO.FileAttributes]::ReparsePoint)) { return }
    $shortcut = $shell.CreateShortcut($path)
    if ($exists -and $shortcut.TargetPath -ne $exe) { return }
    if ($Wanted) {
      $shortcut.TargetPath = $exe
      $shortcut.WorkingDirectory = $directory
      $shortcut.IconLocation = (Join-Path $directory "resources\RSNote-$Version.ico") + ',0'
      $shortcut.Description = 'RSNote'
      $shortcut.Save()
    } else {
      Remove-Item -LiteralPath $path
    }
  } catch {
    Write-Warning "Could not update $path. $($_.Exception.Message)"
  }
}
Sync-RSNoteLink ([Environment]::GetFolderPath('Programs')) ($Action -eq 'add')
Sync-RSNoteLink ([Environment]::GetFolderPath('DesktopDirectory')) ($Action -eq 'add' -and $DesktopLink -eq 'yes')

# Preserve expandable references and entries longer than NSIS's string buffer.
$key = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey('Environment')
$owner = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey('Software\RSNote')
try {
  $old = $key.GetValue('Path', $null, 'DoNotExpandEnvironmentNames')
  $kind = if ($null -eq $old) { 'ExpandString' } else { $key.GetValueKind('Path') }
  $parts = @()
  if ($old) { $parts = $old.Split(';') }
  $owned = $owner.GetValue('PathEntry')
  if ($Action -eq 'add') {
    if ($Bin.Contains(';') -or !(Test-Path -LiteralPath (Join-Path $Bin 'rsnote.exe') -PathType Leaf)) {
      throw 'Invalid CLI location'
    }
    if ($owned -and $owned -ne $Bin) { throw 'Uninstall the previous location first.' }
    foreach ($entry in $parts) {
      if ([Environment]::ExpandEnvironmentVariables($entry.Trim('"')).TrimEnd('\') -eq $Bin) { return }
    }
    $new = ($parts + $Bin) -join ';'
    if ($new.Length -ge 32767) { throw 'PATH is too long' }
    $key.SetValue('Path', $new, $kind)
    $owner.SetValue('PathEntry', $Bin)
  } elseif ($owned -eq $Bin) {
    $index = [array]::LastIndexOf($parts, $owned)
    if ($index -ge 0) {
      $remaining = [Collections.Generic.List[string]]::new()
      foreach ($entry in $parts) { $remaining.Add($entry) }
      $remaining.RemoveAt($index)
      $key.SetValue('Path', ($remaining -join ';'), $kind)
    }
    $owner.DeleteValue('PathEntry')
  }
} finally {
  $key.Close()
  $owner.Close()
}
