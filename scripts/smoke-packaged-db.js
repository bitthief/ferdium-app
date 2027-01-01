#!/usr/bin/env node
/**
 * Packaging smoke check: fails when a PACKAGED app cannot load its database driver.
 *
 * Run after electron-builder:  node scripts/smoke-packaged-db.js [out]
 *
 * For every app.asar under the output folder (every OS and architecture built):
 *  1. static, any architecture: reads the asar index and resolves, the way Node does, every
 *     dependency sqlite3 loads (bindings, ...), checks the versions, and looks for the native
 *     node_sqlite3.node file;
 *  2. live, when the app matches this machine's architecture: starts the packaged executable with
 *     ELECTRON_RUN_AS_NODE=1 on this same file ("--probe"), which requires sqlite3 from
 *     resources/app.asar and runs a query on an in-memory database.
 *
 * Background: release 7.2.4 shipped without node_modules/string-width (the packager dropped it,
 * see patches/app-builder-lib@*.patch), so sqlite3 5.1.6 never loaded and every database route gave 500.
 */
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const { createRequire } = require('node:module');
const path = require('node:path');

const PROBE_TIMEOUT_MS = 60_000;
const DRIVER = 'sqlite3';
// Used when the driver is installed or compiled, never by the running app
const INSTALL_ONLY = new Set(['node-addon-api', 'prebuild-install', 'tar']);

const log = text => process.stdout.write(`${text}\n`);

// ---------------------------------------------------------------------------------------------
// Live part: runs inside the packaged Electron binary (as Node) and loads the driver for real.
function probe(asarPath) {
  const fail = error => {
    process.stderr.write(`${error?.stack ?? error}\n`);
    process.exit(1);
  };
  process.on('uncaughtException', fail);
  if (!process.versions.electron) {
    fail('the probe must run in the packaged Electron binary');
  }
  const appRequire = createRequire(path.join(asarPath, 'package.json'));
  const sqlite3 = appRequire(DRIVER);
  const db = new sqlite3.Database(':memory:', openError => {
    if (openError) fail(openError);
    db.get('SELECT sqlite_version() AS version', (queryError, row) => {
      if (queryError) fail(queryError);
      log(`  live: in-memory database answered, SQLite ${row.version}`);
      db.close();
    });
  });
}

// ---------------------------------------------------------------------------------------------
// Static part: the asar index, read without Electron.
function openAsar(asarPath) {
  const fd = fs.openSync(asarPath, 'r');
  const sizes = Buffer.alloc(16);
  fs.readSync(fd, sizes, 0, 16, 0);
  const json = Buffer.alloc(sizes.readUInt32LE(12));
  fs.readSync(fd, json, 0, json.length, 16);
  const index = JSON.parse(json.toString('utf8'));
  const dataStart = 8 + sizes.readUInt32LE(4);

  const entry = file => {
    let node = index;
    for (const part of file.split('/')) {
      node = node?.files?.[part];
    }
    return node;
  };
  const readJson = file => {
    const node = entry(file);
    if (node.unpacked) {
      return JSON.parse(
        fs.readFileSync(path.join(`${asarPath}.unpacked`, file), 'utf8'),
      );
    }
    const content = Buffer.alloc(node.size);
    fs.readSync(fd, content, 0, node.size, dataStart + Number(node.offset));
    return JSON.parse(content.toString('utf8'));
  };
  return { entry, readJson, close: () => fs.closeSync(fd) };
}

// Node's lookup: <dir>/node_modules/<name>, then the same in every folder above
function resolveInAsar(asar, fromDir, name) {
  let dir = fromDir;
  for (;;) {
    const candidate = path.posix.join(dir, 'node_modules', name);
    if (
      path.posix.basename(dir) !== 'node_modules' &&
      asar.entry(`${candidate}/package.json`)
    ) {
      return candidate;
    }
    if (dir === '.') return null;
    dir = path.posix.dirname(dir);
  }
}

function checkStatic(asarPath) {
  // eslint-disable-next-line global-require -- not needed (and not wanted) in the probe
  const semver = require('semver');
  const asar = openAsar(asarPath);
  const problems = [];
  const start = resolveInAsar(asar, '.', DRIVER);
  if (!start) problems.push(`${DRIVER} is not in the archive`);
  const seen = new Set(start ? [start] : []);
  for (const dir of seen) {
    const { dependencies = {} } = asar.readJson(`${dir}/package.json`);
    const loaded = Object.entries(dependencies).filter(
      ([name]) => dir !== start || !INSTALL_ONLY.has(name),
    );
    for (const [name, range] of loaded) {
      const found = resolveInAsar(asar, dir, name);
      if (found) {
        const { version } = asar.readJson(`${found}/package.json`);
        if (semver.validRange(range) && !semver.satisfies(version, range)) {
          problems.push(
            `${dir} wants ${name}@${range} but resolves ${found} (${version})`,
          );
        }
        seen.add(found);
      } else {
        problems.push(`${dir} cannot resolve ${name}@${range}`);
      }
    }
  }
  asar.close();

  const unpacked = path.join(`${asarPath}.unpacked`, 'node_modules', DRIVER);
  const hasBinding =
    fs.existsSync(unpacked) &&
    fs
      .readdirSync(unpacked, { recursive: true })
      .some(file => path.basename(file) === 'node_sqlite3.node');
  if (!hasBinding) problems.push(`no node_sqlite3.node under ${unpacked}`);

  log(
    `  static: ${seen.size} packages behind ${DRIVER} checked, ${problems.length} problem(s)`,
  );
  return problems;
}

// ---------------------------------------------------------------------------------------------
function executableFor(asarPath, identity) {
  const appDir = path.dirname(path.dirname(asarPath));
  const candidates = [
    path.join(appDir, `${identity.productName}.exe`),
    path.join(appDir, 'MacOS', identity.productName),
    path.join(appDir, identity.executableName),
  ];
  return candidates.find(file => fs.existsSync(file));
}

function checkLive(asarPath, executable) {
  const result = spawnSync(executable, [__filename, '--probe', asarPath], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    encoding: 'utf8',
    timeout: PROBE_TIMEOUT_MS,
  });
  process.stdout.write(result.stdout ?? '');
  if (result.status === 0) return [];
  const reason =
    result.error?.message ??
    `exit code ${result.status}, signal ${result.signal}`;
  return [
    `${executable} could not load ${DRIVER} (${reason})\n${result.stderr ?? ''}`,
  ];
}

function main() {
  const outDir = path.resolve(process.argv[2] ?? 'out');
  // eslint-disable-next-line global-require -- see above
  const identity = require('../src/fork-identity-data.json');
  const archives = fs
    .readdirSync(outDir, { recursive: true })
    .filter(file => path.basename(file) === 'app.asar')
    .map(file => path.join(outDir, file));
  if (archives.length === 0) throw new Error(`no app.asar under ${outDir}`);

  const problems = [];
  let liveRuns = 0;
  for (const asarPath of archives) {
    log(`${path.relative(outDir, asarPath)}`);
    problems.push(
      ...checkStatic(asarPath).map(problem => `${asarPath}: ${problem}`),
    );

    // electron-builder's folders: win-unpacked, win-arm64-unpacked, linux-unpacked, mac, mac-arm64, ...
    const relative = path.relative(outDir, asarPath);
    const arch = /arm64/.test(relative)
      ? 'arm64'
      : /universal/.test(relative)
        ? process.arch
        : 'x64';
    const executable = executableFor(asarPath, identity);
    if (!executable) {
      log(
        '  live: skipped, no executable next to the archive (static check only)',
      );
    } else if (arch === process.arch) {
      liveRuns += 1;
      problems.push(...checkLive(asarPath, executable));
    } else {
      log(
        `  live: skipped, the app is ${arch} and this machine is ${process.arch} (static check only)`,
      );
    }
  }
  if (liveRuns === 0)
    problems.push(`no packaged app for ${process.arch} was started`);

  if (problems.length > 0) {
    throw new Error(
      `the packaged app cannot load its database driver:\n- ${problems.join('\n- ')}`,
    );
  }
  log(`OK: ${archives.length} packaged app(s), ${liveRuns} started`);
}

if (process.argv[2] === '--probe') {
  probe(process.argv[3]);
} else {
  main();
}
