$ErrorActionPreference = 'Stop'

# Filled by packaging/scripts/New-ReleasePackages.ps1 at release time.
$url64      = '__URL64__'
$checksum64 = '__CHECKSUM64__'

# electron-builder's NSIS installer: /S silent, /currentuser per-user install (the config sets perMachine: false).
$packageArgs = @{
  packageName    = $env:ChocolateyPackageName
  fileType       = 'exe'
  softwareName   = '__PRODUCT_NAME__*'
  silentArgs     = '/S /currentuser'
  validExitCodes = @(0)
}

$pp = Get-PackageParameters
if ($pp['InstallerPath']) {
  # Offline install from a local copy of the release asset (for example a file the Sandbox already downloaded).
  $file = $pp['InstallerPath']
  if (-not (Test-Path -LiteralPath $file -PathType Leaf)) {
    throw "InstallerPath '$file' does not exist."
  }
  Get-ChecksumValid -File $file -Checksum $checksum64 -ChecksumType 'sha256'
  Install-ChocolateyInstallPackage @packageArgs -File64 $file
} else {
  Install-ChocolateyPackage @packageArgs -Url64bit $url64 -Checksum64 $checksum64 -ChecksumType64 'sha256'
}
