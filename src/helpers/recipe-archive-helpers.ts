import tar from 'tar';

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
 * Lists the archive first and refuses it if any entry is unsafe, then
 * extracts it without `preservePaths`, filtering with the same rule as a
 * second line of defence.
 */
export const extractRecipeArchive = async (
  archive: string,
  targetDirectory: string,
  onwarn: (code: string, message: string) => void = () => {},
): Promise<void> => {
  const problems: string[] = [];

  await tar.t({
    file: archive,
    onentry: entry => {
      const reason = unsafeArchiveEntryReason(entry.path, entry.type ?? '');
      if (reason) {
        problems.push(describe(entry.path, reason));
      }
    },
  });

  if (problems.length > 0) {
    throw new UnsafeRecipeArchiveError(archive, problems);
  }

  await tar.x({
    file: archive,
    cwd: targetDirectory,
    preservePaths: false,
    unlink: true,
    preserveOwner: false,
    filter: (entryPath, entry) => {
      // At runtime this is tar's ReadEntry, whose `type` is a name such as
      // 'File' (the FileStat typing does not say so).
      const type = String((entry as unknown as { type?: unknown }).type ?? '');
      const reason = unsafeArchiveEntryReason(entryPath, type);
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
