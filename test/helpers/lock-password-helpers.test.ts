import { createHash, randomBytes, scryptSync } from 'node:crypto';
import {
  LOCK_PASSWORD_PARAMS,
  LOCK_PASSWORD_REDACTED,
  hashLockPassword,
  parseScryptHash,
  redactLockPassword,
  verifyLockPassword,
  withoutLockPassword,
} from '../../src/helpers/lock-password-helpers';
import { hash as legacyHash } from '../../src/helpers/password-helpers';

describe('lock-password-helpers', () => {
  describe('hashLockPassword', () => {
    it('produces the versioned scrypt format with the current parameters', async () => {
      const stored = await hashLockPassword('correct horse');
      const parts = stored.split('$');

      expect(parts).toHaveLength(6);
      expect(parts[0]).toBe('scrypt');
      expect(Number(parts[1])).toBe(LOCK_PASSWORD_PARAMS.N);
      expect(Number(parts[2])).toBe(LOCK_PASSWORD_PARAMS.r);
      expect(Number(parts[3])).toBe(LOCK_PASSWORD_PARAMS.p);
      expect(Buffer.from(parts[4], 'base64').length).toBeGreaterThanOrEqual(16);
      expect(Buffer.from(parts[5], 'base64').length).toBe(32);
    });

    it('uses a random salt for every hash', async () => {
      const first = await hashLockPassword('same password');
      const second = await hashLockPassword('same password');

      expect(first).not.toBe(second);
    });

    it('refuses an empty password', async () => {
      await expect(hashLockPassword('')).rejects.toThrow(TypeError);
    });
  });

  describe('verifyLockPassword', () => {
    it('accepts the right password for a scrypt hash, without a rehash', async () => {
      const stored = await hashLockPassword('s3cret!');

      await expect(verifyLockPassword('s3cret!', stored)).resolves.toEqual({
        valid: true,
        needsRehash: false,
      });
    });

    it('rejects a wrong password for a scrypt hash', async () => {
      const stored = await hashLockPassword('s3cret!');

      await expect(verifyLockPassword('S3cret!', stored)).resolves.toEqual({
        valid: false,
        needsRehash: false,
      });
    });

    it('accepts a legacy unsalted SHA-256 hash once and asks for a rehash', async () => {
      const stored = legacyHash('old password');

      await expect(verifyLockPassword('old password', stored)).resolves.toEqual(
        {
          valid: true,
          needsRehash: true,
        },
      );
    });

    it('rejects a wrong password for a legacy hash', async () => {
      const stored = createHash('sha256')
        .update('old password')
        .digest('base64');

      await expect(verifyLockPassword('other', stored)).resolves.toEqual({
        valid: false,
        needsRehash: false,
      });
    });

    it('asks for a rehash when the stored scrypt parameters are weaker', async () => {
      // Same format, N=2^14 instead of the current 2^15.
      const salt = randomBytes(16);
      const key = scryptSync('pw', salt, 32, { N: 2 ** 14, r: 8, p: 1 });
      const stored = [
        'scrypt',
        2 ** 14,
        8,
        1,
        salt.toString('base64'),
        key.toString('base64'),
      ].join('$');

      await expect(verifyLockPassword('pw', stored)).resolves.toEqual({
        valid: true,
        needsRehash: true,
      });
    });

    it('never unlocks with an empty or malformed stored value', async () => {
      const results = [
        '',
        'scrypt$',
        'scrypt$16384$8$1$!!$!!',
        'scrypt$3$8$1$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
        `scrypt$${2 ** 24}$8$1$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=`,
        'not base64 at all',
        undefined,
        null,
      ].map(stored => verifyLockPassword('', stored));

      for (const result of await Promise.all(results)) {
        expect(result).toEqual({ valid: false, needsRehash: false });
      }
    });

    it('rejects a non-string password', async () => {
      const stored = await hashLockPassword('pw');

      await expect(verifyLockPassword(undefined, stored)).resolves.toEqual({
        valid: false,
        needsRehash: false,
      });
    });
  });

  describe('parseScryptHash', () => {
    it('rejects parameters above the accepted bounds', () => {
      const salt = Buffer.alloc(16).toString('base64');
      const key = Buffer.alloc(32).toString('base64');

      expect(
        parseScryptHash(`scrypt$${2 ** 21}$8$1$${salt}$${key}`),
      ).toBeNull();
      expect(parseScryptHash(`scrypt$16384$64$1$${salt}$${key}`)).toBeNull();
      expect(parseScryptHash(`scrypt$16384$8$32$${salt}$${key}`)).toBeNull();
      expect(parseScryptHash(`scrypt$16384$8$1$${salt}$${key}`)).not.toBeNull();
    });
  });

  describe('redactLockPassword / withoutLockPassword', () => {
    it('replaces a stored hash with a placeholder', () => {
      expect(
        redactLockPassword({ lockedPassword: 'scrypt$x', locked: true }),
      ).toEqual({ lockedPassword: LOCK_PASSWORD_REDACTED, locked: true });
      expect(redactLockPassword({ lockedPassword: '' })).toEqual({
        lockedPassword: '',
      });
      expect(redactLockPassword({ locked: false })).toEqual({ locked: false });
    });

    it('drops the lock password from a renderer update', () => {
      expect(
        withoutLockPassword({ lockedPassword: LOCK_PASSWORD_REDACTED, a: 1 }),
      ).toEqual({ a: 1 });
      expect(withoutLockPassword({ a: 1 })).toEqual({ a: 1 });
    });
  });
});
