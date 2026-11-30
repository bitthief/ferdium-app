# About this fork

This repository is a fork of [Ferdium](https://github.com/ferdium/ferdium-app). It follows upstream's `develop` branch
and adds its own build, release and packaging setup. Application changes, when there are any, are listed in each
release's notes and in the history (`git log <upstream>/develop..develop`).

## Credit and licence

Ferdium is the work of the [Ferdium contributors](https://github.com/ferdium/ferdium-app/graphs/contributors). It is a
continuation of [Ferdi](https://github.com/getferdi/ferdi), which is a hard fork of
[Franz](https://github.com/meetfranz/franz) by Stefan Malzner and its contributors. This fork keeps their copyright
notices and the [Apache License 2.0](LICENSE.md); the service recipes in the `recipes` submodule keep their MIT
licence. Upstream's name and logo belong to the Ferdium project.

## What differs from upstream

- **Continuous integration.** `builds.yml` runs lint, tests and unsigned builds on macOS, Linux and Windows without any
  secret. Upstream's nightly version-bump job, its branch publishing and the winget, Homebrew, Reddit, tagging and
  stale-issue workflows are guarded to `ferdium/ferdium-app`, so they do not run here.
- **Releases.** `fork-release.yml` builds a release from a pushed tag `v<version>` and publishes it in this
  repository: installers, the in-app updater's metadata, `SHA256SUMS`, a chocolatey package and winget manifests. See
  [packaging/README.md](packaging/README.md) for the asset names and the install options.
- **No update checks.** The app does not ask the release feed and shows no update controls: `updateChecks` in
  `src/fork-identity-data.json` is `false`. A new version is installed from outside the app (chocolatey, winget, the
  installer). Set it to `true` before a build to get the in-app updater back, which then updates from this
  fork's releases.
- **Ending the app from outside.** `Ferdium --quit` ends the running instance without a question and exits with
  code 0 when none runs. The end of the operating system session, a termination signal and a close sent to the
  window from outside (`taskkill` without `/F`) go the same way: the window state is saved at once, then within
  three seconds the sessions are flushed and the internal server is stopped and its database closed (the app waits
  for the close), then the app quits. At the end of a Windows session only the first step is reliable: Windows may
  end the process before the flush and the close are through. The window state is also saved a second after every
  move or resize, so it does not depend on the end either.
- **Internal server.** It listens on `127.0.0.1` only and answers only requests addressed to that host and port.
- **Supply chain.** Every workflow action is pinned to a commit SHA; Dependabot updates actions, npm packages and the
  recipes submodule; CodeQL, dependency review, OpenSSF Scorecard, gitleaks on new commits and a report-only
  `pnpm audit` run in CI.
- **Upstream sync.** `sync-upstream.yml` opens a pull request each week when upstream's `develop` or the recipes
  repository has moved on. Nothing is merged automatically.

## How releases are built

1. Set `"version"` in `package.json` and merge it to `develop`.
2. Tag that commit `v<version>` and push the tag.
3. The workflow checks the tag against `package.json`, builds on Windows, Linux and macOS (macOS is optional: a failed
   macOS build does not stop the release), attests every file, and publishes the GitHub Release.

The builds are made on GitHub-hosted runners from the tagged commit; nothing is uploaded from a personal machine.

## Verifying a download

The Windows and Linux files are not code-signed. Check a file before running it:

```sh
sha256sum -c SHA256SUMS --ignore-missing
gh attestation verify <file> --repo <owner>/<repo>
```

On Windows without these tools, compare `(Get-FileHash <file> -Algorithm SHA256).Hash` with the file's line in
`SHA256SUMS`. The attestation links the file to the workflow run and commit that built it.
