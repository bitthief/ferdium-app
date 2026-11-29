<#
.SYNOPSIS
  Builds the chocolatey package (.nupkg) and the winget manifests (.zip) for one release of the fork.

.DESCRIPTION
  Called by .github/workflows/fork-release.yml on the Windows runner after electron-builder. It reads the x64 (and,
  when present, arm64) NSIS installer from -InputDir, computes their SHA-256, fills the templates under
  packaging/chocolatey/template and packaging/winget, and writes into -OutputDir:
    <AppId>.<Version>.nupkg
    <AppId>-<Version>-winget.zip   (manifests/<first letter>/<publisher>/<name>/<Version>/*.yaml layout)
  Nothing is pushed anywhere: the workflow attaches both files to the GitHub Release.

  Runs on Windows PowerShell 5.1 and PowerShell 7. -SkipPack fills the templates without calling 'choco pack'
  (for a local check on a machine without chocolatey).

.EXAMPLE
  pwsh -File packaging/scripts/New-ReleasePackages.ps1 -Version 7.2.4 -Tag v7.2.4 -Owner someone -Repo ferdium-app `
    -AppId ferdium-fork -ProductName Ferdium -AssetStem Ferdium -WingetId someone.ferdium-fork -InputDir out -OutputDir out/packages
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory)] [string] $Version,
  [Parameter(Mandatory)] [string] $Tag,
  [Parameter(Mandatory)] [string] $Owner,
  [Parameter(Mandatory)] [string] $Repo,
  [Parameter(Mandatory)] [string] $AppId,
  [Parameter(Mandatory)] [string] $ProductName,
  [Parameter(Mandatory)] [string] $AssetStem,
  [Parameter(Mandatory)] [string] $WingetId,
  [Parameter(Mandatory)] [string] $InputDir,
  [Parameter(Mandatory)] [string] $OutputDir,
  [string] $TemplateRoot = (Join-Path $PSScriptRoot '..'),
  [string] $ReleaseDate = ((Get-Date).ToUniversalTime().ToString('yyyy-MM-dd')),
  [switch] $SkipPack
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

if ($AppId -notmatch '^[A-Za-z0-9][A-Za-z0-9._-]*$') { throw "AppId '$AppId' is not a valid package id." }
if ($WingetId -notmatch '^[^.\s\\/:*?"<>|]{1,32}(\.[^.\s\\/:*?"<>|]{1,32}){1,7}$') { throw "WingetId '$WingetId' is not a valid winget identifier." }
if ($Tag -ne "v$Version") { throw "Tag '$Tag' does not match version '$Version' (expected v$Version)." }

$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
$InputDir = (Resolve-Path -LiteralPath $InputDir).Path
New-Item -ItemType Directory -Force -Path $OutputDir | Out-Null
$OutputDir = (Resolve-Path -LiteralPath $OutputDir).Path
$TemplateRoot = (Resolve-Path -LiteralPath $TemplateRoot).Path

function Get-Installer([string] $Arch, [bool] $Required) {
  $name = "$AssetStem-win-AutoSetup-$Version-$Arch.exe"
  $path = Join-Path $InputDir $name
  if (Test-Path -LiteralPath $path -PathType Leaf) {
    return [pscustomobject]@{
      Name   = $name
      Path   = $path
      Sha256 = (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash.ToLowerInvariant()
      Url    = "https://github.com/$Owner/$Repo/releases/download/$Tag/$name"
    }
  }
  if ($Required) {
    $have = (Get-ChildItem -LiteralPath $InputDir -Filter '*.exe' | ForEach-Object Name) -join ', '
    throw "Installer '$name' not found in $InputDir (found: $have)."
  }
  return $null
}

function Expand-Template([string] $Text, [hashtable] $Values) {
  foreach ($key in $Values.Keys) { $Text = $Text.Replace("__${key}__", [string]$Values[$key]) }
  $left = [regex]::Matches($Text, '__[A-Z0-9_]+__') | ForEach-Object Value | Sort-Object -Unique
  if ($left) { throw "Unfilled placeholders: $($left -join ', ')" }
  return $Text
}

$x64 = Get-Installer 'x64' $true
$arm64 = Get-Installer 'arm64' $false

$values = @{
  APP_ID       = $AppId
  VERSION      = $Version
  TAG          = $Tag
  OWNER        = $Owner
  REPO         = $Repo
  PRODUCT_NAME = $ProductName
  WINGET_ID    = $WingetId
  URL64        = $x64.Url
  CHECKSUM64   = $x64.Sha256
  SHA256_X64   = $x64.Sha256
  RELEASE_DATE = $ReleaseDate
}

# --- chocolatey ---------------------------------------------------------------------------------------------------
$stage = Join-Path ([System.IO.Path]::GetTempPath()) ("release-packages-" + [guid]::NewGuid().ToString('N'))
try {
  $chocoStage = Join-Path $stage $AppId
  New-Item -ItemType Directory -Force -Path (Join-Path $chocoStage 'tools') | Out-Null
  $chocoTemplate = Join-Path $TemplateRoot 'chocolatey/template'

  $nuspecText = [System.IO.File]::ReadAllText((Join-Path $chocoTemplate 'package.nuspec'), $utf8NoBom)
  $nuspecPath = Join-Path $chocoStage "$AppId.nuspec"
  [System.IO.File]::WriteAllText($nuspecPath, (Expand-Template $nuspecText $values), $utf8NoBom)
  [xml](Get-Content -LiteralPath $nuspecPath -Raw) | Out-Null   # fails on malformed XML

  foreach ($script in Get-ChildItem -LiteralPath (Join-Path $chocoTemplate 'tools') -Filter '*.ps1') {
    $text = [System.IO.File]::ReadAllText($script.FullName, $utf8NoBom)
    [System.IO.File]::WriteAllText((Join-Path $chocoStage "tools/$($script.Name)"), (Expand-Template $text $values), $utf8NoBom)
  }

  if ($SkipPack) {
    $keep = Join-Path $OutputDir "chocolatey-$AppId"
    if (Test-Path -LiteralPath $keep) { Remove-Item -LiteralPath $keep -Recurse -Force }
    Copy-Item -LiteralPath $chocoStage -Destination $keep -Recurse
    Write-Host "Filled chocolatey sources (not packed): $keep"
  } else {
    & choco pack $nuspecPath --outputdirectory $OutputDir --limit-output
    if ($LASTEXITCODE -ne 0) { throw "choco pack failed with exit code $LASTEXITCODE." }
    $nupkg = Join-Path $OutputDir "$AppId.$Version.nupkg"
    if (-not (Test-Path -LiteralPath $nupkg)) {
      $made = (Get-ChildItem -LiteralPath $OutputDir -Filter '*.nupkg' | ForEach-Object Name) -join ', '
      throw "Expected $nupkg; choco pack wrote: $made"
    }
    Write-Host "Chocolatey package: $nupkg"
  }

  # --- winget ---------------------------------------------------------------------------------------------------
  $publisherPart, $namePart = $WingetId.Split('.', 2)
  $rel = "manifests/$($publisherPart.Substring(0,1).ToLowerInvariant())/$publisherPart/$($namePart.Replace('.', '/'))/$Version"
  $wingetStage = Join-Path $stage 'winget'
  $manifestDir = Join-Path $wingetStage $rel
  New-Item -ItemType Directory -Force -Path $manifestDir | Out-Null

  $arm64Block = ''
  if ($arm64) {
    $arm64Block = "  - Architecture: arm64`n    InstallerUrl: $($arm64.Url)`n    InstallerSha256: $($arm64.Sha256)"
  }
  $wingetTemplate = Join-Path $TemplateRoot 'winget'
  $files = @{
    'version.yaml.template'       = "$WingetId.yaml"
    'installer.yaml.template'     = "$WingetId.installer.yaml"
    'defaultLocale.yaml.template' = "$WingetId.locale.en-US.yaml"
  }
  foreach ($template in $files.Keys) {
    $text = [System.IO.File]::ReadAllText((Join-Path $wingetTemplate $template), $utf8NoBom)
    $text = [regex]::Replace($text, '(?m)^[ \t]*# __ARM64_INSTALLER__[^\r\n]*(\r?\n)?', $(if ($arm64Block) { "$arm64Block`n" } else { '' }))
    [System.IO.File]::WriteAllText((Join-Path $manifestDir $files[$template]), (Expand-Template $text $values), $utf8NoBom)
  }

  $zip = Join-Path $OutputDir "$AppId-$Version-winget.zip"
  if (Test-Path -LiteralPath $zip) { Remove-Item -LiteralPath $zip -Force }
  Compress-Archive -Path (Join-Path $wingetStage 'manifests') -DestinationPath $zip
  if ($SkipPack) {
    $keep = Join-Path $OutputDir 'winget'
    if (Test-Path -LiteralPath $keep) { Remove-Item -LiteralPath $keep -Recurse -Force }
    Copy-Item -LiteralPath $wingetStage -Destination $keep -Recurse
  }
  Write-Host "winget manifests: $zip ($rel)"
} finally {
  if (Test-Path -LiteralPath $stage) { Remove-Item -LiteralPath $stage -Recurse -Force }
}
