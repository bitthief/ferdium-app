import { createReadStream } from 'node:fs';
import { Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGunzip } from 'node:zlib';
import { extract, list } from 'tar';

/**
 * Safe extraction of recipe archives (.tar.gz) downloaded from the recipe
 * server or shipped with the app.
 *
 * A recipe archive only needs plain files and directories below the target
 * directory. Anything else - absolute paths, `..` segments, drive letters,
 * symbolic or hard links, devices, FIFOs - is refused, and the whole archive
 * is rejected (fail closed) instead of being partly extracted.
 */

const ALLOWED_ENTRY_TYPES = new Set([
  'File',
  'OldFile',
  'ContiguousFile',
  'Directory',
]);

// One path segment: what recipe ids look like on the recipe server.
const SAFE_ID = /^[\dA-Za-z][\w.-]{0,127}$/;

export const isSafeRecipeId = (id: unknown): id is string =>
  typeof id === 'string' && SAFE_ID.test(id);

export const unsafeArchiveEntryReason = (
  entryPath: string,
  entryType: string,
): string | null => {
  if (!ALLOWED_ENTRY_TYPES.has(entryType)) {
    return `entry type ${entryType} is not allowed`;
  }
  if (typeof entryPath !== 'string' || entryPath === '') {
    return 'empty path';
  }
  if (entryPath.includes('\0')) {
    return 'path contains a NUL byte';
  }
  // POSIX absolute, Windows root-relative or UNC, or a drive letter.
  if (/^[/\\]/.test(entryPath) || /^[A-Za-z]:/.test(entryPath)) {
    return 'absolute path';
  }
  if (entryPath.split(/[/\\]/).includes('..')) {
    return "path contains '..'";
  }
  return null;
};

export class UnsafeRecipeArchiveError extends Error {
  readonly problems: string[];

  constructor(archive: string, problems: string[]) {
    super(
      `Refusing to extract recipe archive ${archive}: ${problems
        .slice(0, 5)
        .join('; ')}${problems.length > 5 ? '; ...' : ''}`,
    );
    this.name = 'UnsafeRecipeArchiveError';
    this.problems = problems;
  }
}

const describe = (entryPath: string, reason: string): string =>
  `${JSON.stringify(entryPath)} (${reason})`;

/**
 * Unpacks a gzip archive to nowhere and throws if it is damaged or cut short:
 * zlib checks the length and the checksum at the end, tar does not always
 * report them.
 */
const verifyGzip = async (archive: string): Promise<void> => {
  try {
    await pipeline(
      createReadStream(archive),
      createGunzip(),
      new Writable({ write: (_chunk, _encoding, done) => done() }),
    );
  } catch (error) {
    throw new UnsafeRecipeArchiveError(archive, [
      `damaged gzip data: ${error instanceof Error ? error.message : error}`,
    ]);
  }
};

/**
 * Checks a `.gz` archive as a whole, lists it and refuses it if any entry is
 * unsafe, then extracts it without `preservePaths`, filtering with the same
 * rule as a second line of defence.
 */
export const extractRecipeArchive = async (
  archive: string,
  targetDirectory: string,
  onwarn: (code: string, message: string) => void = () => {},
): Promise<void> => {
  const problems: string[] = [];

  if (archive.endsWith('.gz')) {
    await verifyGzip(archive);
  }

  await list({
    file: archive,
    onEntry: entry => {
      const reason = unsafeArchiveEntryReason(entry.path, entry.type ?? '');
      if (reason) {
        problems.push(describe(entry.path, reason));
      }
    },
  });

  if (problems.length > 0) {
    throw new UnsafeRecipeArchiveError(archive, problems);
  }

  await extract({
    file: archive,
    cwd: targetDirectory,
    preservePaths: false,
    unlink: true,
    preserveOwner: false,
    filter: (entryPath, entry) => {
      const reason = unsafeArchiveEntryReason(entryPath, entry.type ?? '');
      if (reason) {
        problems.push(describe(entryPath, reason));
        return false;
      }
      return true;
    },
    onwarn: (code: string, message: string) => onwarn(code, message),
  });

  if (problems.length > 0) {
    throw new UnsafeRecipeArchiveError(archive, problems);
  }
};
