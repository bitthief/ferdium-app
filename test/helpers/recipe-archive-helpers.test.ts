import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { ensureDirSync, removeSync } from 'fs-extra';
import {
  UnsafeRecipeArchiveError,
  extractRecipeArchive,
  isSafeRecipeId,
  unsafeArchiveEntryReason,
} from '../../src/helpers/recipe-archive-helpers';

// Builds an uncompressed ustar archive by hand, so tests can contain entries
// that a normal archiver refuses to write (`..`, absolute paths, links).
interface RawEntry {
  path: string;
  type?: '0' | '1' | '2' | '5';
  content?: string;
  linkpath?: string;
}

const octal = (value: number, length: number) =>
  `${value.toString(8).padStart(length - 1, '0')}\0`;

const header = (entry: RawEntry, size: number): Buffer => {
  const block = Buffer.alloc(512, 0);
  const write = (value: string, offset: number, length: number) =>
    block.write(value, offset, length, 'utf8');

  write(entry.path, 0, 100);
  write(octal(0o644, 8), 100, 8);
  write(octal(0, 8), 108, 8);
  write(octal(0, 8), 116, 8);
  write(octal(size, 12), 124, 12);
  write(octal(0, 12), 136, 12);
  write('        ', 148, 8);
  write(entry.type ?? '0', 156, 1);
  write(entry.linkpath ?? '', 157, 100);
  write('ustar\0', 257, 6);
  write('00', 263, 2);

  let sum = 0;
  for (const byte of block) {
    sum += byte;
  }
  write(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 8);
  return block;
};

const buildTar = (entries: RawEntry[]): Buffer => {
  const blocks: Buffer[] = [];
  for (const entry of entries) {
    const body = Buffer.from(entry.content ?? '', 'utf8');
    const isFile = (entry.type ?? '0') === '0';
    blocks.push(header(entry, isFile ? body.length : 0));
    if (isFile && body.length > 0) {
      const padded = Buffer.alloc(Math.ceil(body.length / 512) * 512, 0);
      body.copy(padded);
      blocks.push(padded);
    }
  }
  blocks.push(Buffer.alloc(1024, 0));
  return Buffer.concat(blocks);
};

describe('recipe-archive-helpers', () => {
  let workDirectory: string;
  let target: string;

  beforeEach(() => {
    workDirectory = mkdtempSync(join(tmpdir(), 'ferdium-recipe-archive-'));
    target = join(workDirectory, 'out', 'recipe');
    ensureDirSync(target);
  });

  afterEach(() => {
    removeSync(workDirectory);
  });

  const writeArchive = (entries: RawEntry[]): string => {
    const archive = join(workDirectory, 'recipe.tar');
    writeFileSync(archive, buildTar(entries));
    return archive;
  };

  describe('isSafeRecipeId', () => {
    it.each(['whatsapp', 'franz-custom-website', 'office365-owa', 'a.b_c'])(
      'accepts %s',
      id => {
        expect(isSafeRecipeId(id)).toBe(true);
      },
    );

    it.each(['', '.', '..', '../x', 'a/b', 'a\\b', '-x', 'C:x', undefined, 3])(
      'refuses %p',
      id => {
        expect(isSafeRecipeId(id)).toBe(false);
      },
    );
  });

  describe('unsafeArchiveEntryReason', () => {
    it('accepts plain relative files and directories', () => {
      expect(unsafeArchiveEntryReason('package.json', 'File')).toBeNull();
      expect(unsafeArchiveEntryReason('lib/', 'Directory')).toBeNull();
      expect(unsafeArchiveEntryReason('./icon.svg', 'File')).toBeNull();
    });

    it.each([
      ['../evil.js', 'File'],
      ['lib/../../evil.js', 'File'],
      ['lib\\..\\..\\evil.js', 'File'],
      ['/etc/passwd', 'File'],
      ['\\\\server\\share\\x', 'File'],
      ['C:/Windows/evil.dll', 'File'],
      ['c:evil', 'File'],
      ['link', 'SymbolicLink'],
      ['hard', 'Link'],
      ['dev', 'CharacterDevice'],
      ['fifo', 'FIFO'],
    ])('refuses %s (%s)', (entryPath, entryType) => {
      expect(unsafeArchiveEntryReason(entryPath, entryType)).not.toBeNull();
    });
  });

  describe('extractRecipeArchive', () => {
    it('extracts a well-formed archive', async () => {
      const archive = writeArchive([
        { path: 'package.json', content: '{"id":"demo"}' },
        { path: 'lib/', type: '5' },
        { path: 'lib/webview.js', content: 'module.exports = () => {};' },
      ]);

      await extractRecipeArchive(archive, target);

      expect(readFileSync(join(target, 'package.json'), 'utf8')).toBe(
        '{"id":"demo"}',
      );
      expect(existsSync(join(target, 'lib', 'webview.js'))).toBe(true);
    });

    it('refuses an archive with a .. entry and writes nothing', async () => {
      const archive = writeArchive([
        { path: 'package.json', content: '{}' },
        { path: '../escaped.txt', content: 'x' },
      ]);

      await expect(extractRecipeArchive(archive, target)).rejects.toThrow(
        UnsafeRecipeArchiveError,
      );
      expect(existsSync(join(target, '..', 'escaped.txt'))).toBe(false);
      expect(existsSync(join(target, 'package.json'))).toBe(false);
    });

    it('refuses an archive with an absolute path', async () => {
      const archive = writeArchive([{ path: '/tmp/abs.txt', content: 'x' }]);

      await expect(extractRecipeArchive(archive, target)).rejects.toThrow(
        /absolute path/,
      );
    });

    it('refuses an archive with a symbolic link', async () => {
      const archive = writeArchive([
        { path: 'webview.js', type: '2', linkpath: '../../outside.js' },
      ]);

      await expect(extractRecipeArchive(archive, target)).rejects.toThrow(
        /SymbolicLink/,
      );
      expect(existsSync(join(target, 'webview.js'))).toBe(false);
    });

    it('refuses an archive with a hard link', async () => {
      const archive = writeArchive([
        { path: 'index.js', type: '1', linkpath: 'package.json' },
      ]);

      await expect(extractRecipeArchive(archive, target)).rejects.toThrow(
        /Link/,
      );
    });

    describe('gzip', () => {
      const recipe = gzipSync(
        buildTar([
          { path: 'package.json', content: '{"id":"demo"}' },
          { path: 'webview.js', content: 'module.exports = () => {};' },
        ]),
      );

      const writeGzip = (bytes: Buffer): string => {
        const archive = join(workDirectory, 'recipe.tar.gz');
        writeFileSync(archive, bytes);
        return archive;
      };

      const changed = (position: number): Buffer => {
        const bytes = Buffer.from(recipe);
        bytes[position] = 255 - bytes[position];
        return bytes;
      };

      it('extracts a whole archive', async () => {
        await extractRecipeArchive(writeGzip(recipe), target);

        expect(new Set(readdirSync(target))).toEqual(
          new Set(['package.json', 'webview.js']),
        );
      });

      it.each([
        ['cut in the middle', recipe.subarray(0, recipe.length / 2)],
        ['cut before the checksum', recipe.subarray(0, -8)],
        ['cut in the last bytes', recipe.subarray(0, -1)],
        ['empty', Buffer.alloc(0)],
        ['with a changed first byte', changed(0)],
        [
          'with a changed byte in the data',
          changed(Math.floor(recipe.length / 2)),
        ],
        ['with a changed checksum', changed(recipe.length - 8)],
        ['with a changed length', changed(recipe.length - 1)],
        ['without gzip at all', buildTar([{ path: 'a.js', content: 'x' }])],
      ])('refuses an archive %s and writes nothing', async (_name, bytes) => {
        await expect(
          extractRecipeArchive(writeGzip(bytes), target),
        ).rejects.toThrow(/damaged gzip data/);
        expect(readdirSync(target)).toEqual([]);
      });
    });
  });
});
