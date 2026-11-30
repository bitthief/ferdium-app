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
  for the close), then the app quits. Every quit, the user's own from the menu or the tray too, has a hard bound:
  when the app is still running eight seconds after the shutdown began (three for those steps, five to quit), the
  process exits. That bound is a timer in the main process, so it cannot cut through a main process that does not run
  its timers at all. At the end of a Windows session only the first step is reliable: Windows may end the process
  before the flush and the close are through. The window state is also saved a second after every move or resize, so
  it does not depend on the end either.
- **Internal server.** It listens on `127.0.0.1` only and answers only requests addressed to that host and port.
- **Supply chain.** Every workflow action is pinned to a commit SHA; Dependabot updates actions, npm packages and the
  recipes submodule; CodeQL, dependency review, OpenSSF Scorecard, gitleaks on new commits and a report-only
  `pnpm audit` run in CI.
- **Upstream sync.** `sync-upstream.yml` opens a pull request each week when upstream's `develop` or the recipes
  repository has moved on. Nothing is merged automatically.

## Changes in 7.2.7

The last round after the first real use of 7.2.6.

- **Dragging a service inside a workspace moves that service.** The tab bar hands the drag over as tab positions, and
  a workspace's stored list can hold entries that are not tabs: the "keep loaded" marker and ids of services that are
  gone. Where such an entry stood in front of the dragged tab, the positions were applied to the stored list as they
  were, so the neighbour moved instead (with the marker first in the list, dragging a service up moved the one above
  it). The drag is now mapped onto the stored list by the services themselves: exactly the dragged service moves, in
  front of the tab it is dropped on when dragged up and behind it when dragged down, and every other entry keeps its
  order. A workspace keeps its own order, saved with the workspace as before; the order of the services outside it
  and of the other workspaces is not touched. Without a workspace the same mapping is used for the hidden disabled
  services (that path was already right).
- **The GPU switches are settings.** Settings > Advanced shows, under "Enable GPU Acceleration", one toggle for each of
  the four switches 7.2.6 added (all on, as before; they count only with acceleration on), and two more, off by
  default: `enable-zero-copy` (rasterizes straight into GPU memory; chrome://gpu lists it, a speed gain is not
  measured) and "Keep services at full speed while Ferdium is in the background" (`disable-renderer-backgrounding`,
  `disable-background-timer-throttling`, `disable-backgrounding-occluded-windows`: no lowered priority and no
  throttled timers while minimised, in the tray or covered, at the cost of CPU and battery; minimised, a 100 ms timer
  in the main window ran 6 times in 5 seconds without it and 50 times with it). Every name is checked against the
  shipped Electron binary, and chrome://gpu shows the switches in use on its "Command Line" row. A change to any of
  them, or to "Enable GPU Acceleration" itself, offers the restart, which upstream did not do for the latter. A switch
  given on the command line still wins over the setting.
- **No MobX warning on a fresh profile.** The todos feature's first-start reaction read the todos settings it wrote;
  each write stores a new object, so once the start counter moved it ran itself a hundred times ("Reaction doesn't
  converge ... Reaction[_firstLaunchReaction]"). It now follows the start counter only and writes only what differs.
  The panel is still hidden on the first start and shown on the second, and opening it during the first start no
  longer gets undone.
- Not changed: "Keep this workspace loaded" is stored as the marker in the workspace's service list by design (the
  server keeps a workspace's name and service list only), so the marker is the setting. The `findDOMNode` warning
  comes from the drag library (react-sortable-hoc 2.0.0) and goes only with a different library.

## Changes in 7.2.6

The first four fix what the first real use of 7.2.5 showed; the first three are in upstream as well (as of the fork's
base).

- **No spin when the output is gone.** Started by a script whose output is a pipe that ends (a logon script that
  starts the apps inline, `wsb exec`) or from a console that closes, the main process ran a full core from its next
  write to stdout or stderr on and did not take a quit: the write failed, the stream's 'error' event became an
  uncaught exception, and the app's own handler logged it to the same stream, and so on. Standard output and error
  now take their own write errors and, after the first, drop what is written to them, and the exception handler
  cannot recurse. Started with a console of its own, or with no output at all, the app was not affected. An app
  without such a handler (Hamsket has none) gets Electron's default, which does not write to the stream again.
- **The keep-loaded marker of a workspace** is stored at most once. Each save of a workspace with "Keep this workspace
  loaded" on added it once more to the workspace's service list (and into the edit form's own list); a list read from
  the server is cleaned of the extra copies, and the stored list is written clean at its next save. Real service ids
  are not touched.
- **Doubled entries in the Windows title bar menu.** "Activate next service" and "Activate previous service" are each
  in the menu twice, one entry per shortcut, one of them hidden. The title bar drawn on Windows does not know the
  `visible` key and showed both; hidden items are now left out of its copy of the menu. The application menu itself
  is unchanged, so the shortcuts behave as in 7.2.5.
- **No feature requests to the internal server.** It has no feature flags; the two requests for them ended in a 404
  at every start.
- **GPU switches.** The main process adds the Chromium switches the Hamsket launcher passes, so they apply however
  the executable is started: `ignore-gpu-blocklist` (Hamsket's `ignore-gpu-blacklist` under Chromium's current
  name), `disable-gpu-driver-bug-workarounds`, `enable-gpu-rasterization` and `enable-native-gpu-memory-buffers`
  (`src/electron/gpuSwitches.ts`). None is added when hardware acceleration is off in the settings or `--disable-gpu`
  is given, and none over a switch given on the command line (or its opposite, `--disable-gpu-rasterization`).
  `ignore-gpu-blocklist` uses the GPU where Chromium's list marks the driver unsafe: a driver crash or a rendering
  fault is the price, and turning hardware acceleration off in the settings is the way back.
- **Quit has a hard bound for every way out** (see "Ending the app from outside"); before, only a quit from outside
  the app had one, armed after the shutdown steps. It is a safety net: no hang of the user's own quit is known
  without the console spin above.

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
