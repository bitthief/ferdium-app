$ErrorActionPreference = 'Stop'

# electron-builder's NSIS uninstaller registers "<productName> <version>" with an UninstallString of the form
# "<dir>\Uninstall <productName>.exe" /currentuser
[array]$keys = Get-UninstallRegistryKey -SoftwareName '__PRODUCT_NAME__ *'

if ($keys.Count -eq 0) {
  Write-Warning "__PRODUCT_NAME__ is not registered as installed; nothing to uninstall."
  return
}
if ($keys.Count -gt 1) {
  Write-Warning "$($keys.Count) matches found; uninstall these by hand:"
  $keys | ForEach-Object { Write-Warning "- $($_.DisplayName)" }
  return
}

$uninstall = $keys[0].UninstallString
if ($uninstall -notmatch '^\s*"([^"]+)"\s*(.*)$') {
  throw "Unexpected UninstallString: $uninstall"
}
$file = $Matches[1]
$arguments = ($Matches[2] + ' /S').Trim()

Uninstall-ChocolateyPackage -PackageName $env:ChocolateyPackageName -FileType 'exe' -File $file `
  -SilentArgs $arguments -ValidExitCodes @(0)
