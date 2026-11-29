# Packaging and release assets

The fork's releases are built by `.github/workflows/fork-release.yml` when a tag `v<version>` is pushed (or by a manual
run naming an existing tag). `<version>` must equal `"version"` in `package.json`; the workflow refuses a mismatch.
A version with a suffix (`7.2.4-nightly.4`) is published as a GitHub *prerelease*, a plain `X.Y.Z` as a normal release.

## Asset names

`<Product>` is `productName` from `package.json` (today `Ferdium`); `<app_id>` is `APP_ID` at the top of the release
workflow (today `ferdium-fork`). The names come from `electron-builder.yml`'s `artifactName` settings and do not change
between releases except for the version.

| File | Platform | Notes |
|---|---|---|
| `<Product>-win-AutoSetup-<version>-x64.exe` | Windows x64 | NSIS installer, per-user; what the packages below install |
| `<Product>-win-AutoSetup-<version>-arm64.exe` | Windows arm64 | NSIS installer |
| `<Product>-win-AutoSetup-<version>.exe` | Windows x64 + arm64 | combined NSIS installer (what `latest.yml` names) |
| `<Product>-win-Portable-<version>-x64.exe` | Windows x64 | portable, no install (`-arm64` and an arch-less combined one too) |
| `<Product>-win-Installer-<version>-arm64.zip` | Windows arm64 | zip of the app |
| `<Product>-linux-Portable-<version>-x86_64.AppImage` | Linux x64 | AppImage |
| `<Product>-linux-<version>-amd64.deb` | Linux x64 | Debian package |
| `<Product>-mac-<version>-<arch>.dmg` | macOS x64, arm64 | only when the optional macOS job succeeded |
| `<Product>-mac-bundle-<version>-<arch>.zip` | macOS x64, arm64 | used by the macOS updater |
| `latest.yml`, `latest-linux.yml`, `latest-mac.yml` | all | electron-updater metadata (the same names for prerelease versions, as in upstream's nightly releases) |
| `*.blockmap` | all | differential-update maps |
| `<app_id>.<version>.nupkg` | Windows | chocolatey package (not on the public gallery) |
| `<app_id>-<version>-winget.zip` | Windows | winget manifests (not submitted to winget-pkgs) |
| `SHA256SUMS` | all | SHA-256 of every file above |

Download URL of any asset: `https://github.com/<owner>/<repo>/releases/download/v<version>/<file>`.

## What is signed

- **Windows**: not code-signed. `verifyUpdateCodeSignature: false` in `electron-builder.yml` lets the in-app updater
  install unsigned updates; the updater still checks each download against the sha512 in `latest.yml`. Signing turns on
  by itself when the secrets `WIN_CSC_LINK` and `WIN_CSC_KEY_PASSWORD` exist.
- **Linux**: not signed.
- **macOS**: unsigned and not notarised unless all of `CSC_LINK`, `CSC_KEY_PASSWORD`, `APPLEID`, `APPLEID_PASSWORD` and
  `APPLE_TEAM_ID` exist. An unsigned build needs right-click > Open (or `xattr -dr com.apple.quarantine`) on first start.
- **Every release file** gets a SLSA build-provenance attestation (Sigstore, stored by GitHub) and a line in
  `SHA256SUMS`. GitHub also records a sha256 `digest` per release asset in its API.

## Verifying a download

```sh
sha256sum -c SHA256SUMS --ignore-missing                     # in the folder holding the downloads
gh attestation verify <file> --repo <owner>/<repo>             # proves the file came from this repository's workflow
```

PowerShell: `(Get-FileHash .\<file> -Algorithm SHA256).Hash` and compare it with the file's line in `SHA256SUMS`.

## Installing and updating in the Sandbox (or any Windows machine)

Three ways, from simplest to most packaged:

1. **Direct download + SHA-256.** Fetch `<Product>-win-AutoSetup-<version>-x64.exe` and `SHA256SUMS` from the release,
   compare the hash, run the installer with `/S /currentuser`. In sandbox-infra's `sandbox-packages.json` this is a
   `github-releases` entry; its updater picks the highest stable release, skips prereleases unless
   `"includePrereleases": true`, and checks the download against GitHub's asset digest:

   ```json
   {
     "name": "ferdium-fork",
     "versionSource": { "type": "github-releases", "repo": "<owner>/<repo>", "tagPattern": "v{version}" },
     "installer": {
       "urlTemplate": "https://github.com/<owner>/<repo>/releases/download/v{version}/Ferdium-win-AutoSetup-{version}-x64.exe",
       "filePattern": "Ferdium-win-AutoSetup-{version}-x64.exe",
       "type": "exe",
       "silentArgs": "/S /currentuser"
     },
     "softwareName": "Ferdium *"
   }
   ```

2. **The release's chocolatey package.** Put `<app_id>.<version>.nupkg` in a folder (or a local chocolatey repository)
   and run `choco install <app_id> --source <folder>` (`choco upgrade` the same way). The package downloads the NSIS
   installer from the release URL and checks it against the SHA-256 written into the package at build time. Offline:
   `choco install <app_id> --source <folder> --params "'/InstallerPath:C:\path\<Product>-win-AutoSetup-<version>-x64.exe'"`
   installs from a local copy after the same check.

3. **The winget manifests.** Unzip `<app_id>-<version>-winget.zip` and run
   `winget install --manifest <unzipped>\manifests\...\<version>`. winget refuses local manifests until an
   administrator runs `winget settings --enable LocalManifestFiles`.

The in-app updater (electron-updater) reads the same releases: the packaged app's `app-update.yml` names this
repository (the release workflow sets it and checks it), so installed copies update from the fork, not from upstream.
Prereleases are offered only when the app's beta-updates setting (`beta`) is on.

## Files here

- `chocolatey/template/` - nuspec and install/uninstall scripts with `__PLACEHOLDER__` fields.
- `winget/*.yaml.template` - version, installer and default-locale manifests (schema 1.6.0).
- `scripts/New-ReleasePackages.ps1` - fills the templates from the workflow's variables and the built installers,
  runs `choco pack`, zips the manifests. Local check without chocolatey: add `-SkipPack`.

Renaming: change `APP_ID`, `PRODUCT_NAME` and `WINGET_ID` at the top of `fork-release.yml`; asset names follow
`productName` in `package.json`.
