param(
  [Parameter(Mandatory)][ValidateSet('add','remove')][string]$Action,
  [Parameter(Mandatory)][string]$Bin
)
$ErrorActionPreference = 'Stop'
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
