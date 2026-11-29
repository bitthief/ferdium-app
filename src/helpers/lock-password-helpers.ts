import {
  createHash,
  randomBytes,
  scrypt as scryptCallback,
  timingSafeEqual,
} from 'node:crypto';

/**
 * Hashing and verification of the app lock password.
 *
 * Stored format (versioned, self-describing):
 *
 *   scrypt$<N>$<r>$<p>$<base64 salt>$<base64 key>
 *
 * Older versions stored an unsalted base64 SHA-256 digest. Such a value still
 * verifies, and the caller re-hashes it into the current format after the
 * next successful unlock (see `needsRehash`).
 *
 * These functions are meant to run in the main process: the renderer only
 * receives `LOCK_PASSWORD_REDACTED` instead of the stored value.
 */

export const LOCK_PASSWORD_SCHEME = 'scrypt';

// IPC channels handled in src/electron/ipc-api/lockPassword.ts.
export const LOCK_PASSWORD_VERIFY = 'lock-password:verify';
export const LOCK_PASSWORD_SET = 'lock-password:set';

// Value the renderer sees instead of the stored hash when a password is set.
export const LOCK_PASSWORD_REDACTED = '********';

// OWASP Password Storage Cheat Sheet lists N=2^15, r=8, p=3 as one of the
// equivalent minimum scrypt configurations (32 MiB of memory per hash).
export const LOCK_PASSWORD_PARAMS = {
  N: 2 ** 15,
  r: 8,
  p: 3,
};

const SALT_BYTES = 16;
const KEY_BYTES = 32;

// Bounds accepted when reading a stored hash, so a corrupted or tampered
// settings file cannot make verification allocate unbounded memory.
const MAX_N = 2 ** 20;
const MAX_R = 32;
const MAX_P = 16;
const MAX_MEMORY = 256 * 1024 * 1024;

interface ScryptParams {
  N: number;
  r: number;
  p: number;
}

interface ParsedScryptHash extends ScryptParams {
  salt: Buffer;
  key: Buffer;
}

export interface LockPasswordVerification {
  valid: boolean;
  needsRehash: boolean;
}

// Node rejects scrypt calls where roughly 128 * N * r exceeds `maxmem`
// (32 MiB by default), which N=2^15, r=8 already reaches.
const maxmemFor = ({ N, r }: ScryptParams): number => 256 * N * r;

const deriveKey = (
  password: string,
  salt: Buffer,
  params: ScryptParams,
  keyLength: number,
): Promise<Buffer> =>
  new Promise((resolve, reject) => {
    scryptCallback(
      password,
      salt,
      keyLength,
      { ...params, maxmem: maxmemFor(params) },
      (error, derivedKey) => {
        if (error) {
          reject(error);
        } else {
          resolve(derivedKey);
        }
      },
    );
  });

const isPowerOfTwo = (value: number): boolean =>
  Number.isInteger(value) && value > 1 && Number.isInteger(Math.log2(value));

const BASE64 = /^[\d+/A-Za-z]+={0,2}$/;

export const isScryptHash = (stored: unknown): boolean =>
  typeof stored === 'string' && stored.startsWith(`${LOCK_PASSWORD_SCHEME}$`);

export const parseScryptHash = (stored: string): ParsedScryptHash | null => {
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== LOCK_PASSWORD_SCHEME) {
    return null;
  }

  const [, nPart, rPart, pPart, saltPart, keyPart] = parts;
  if (![nPart, rPart, pPart].every(part => /^\d{1,8}$/.test(part))) {
    return null;
  }
  const N = Number(nPart);
  const r = Number(rPart);
  const p = Number(pPart);

  if (
    !isPowerOfTwo(N) ||
    N > MAX_N ||
    r < 1 ||
    r > MAX_R ||
    p < 1 ||
    p > MAX_P ||
    128 * N * r > MAX_MEMORY
  ) {
    return null;
  }

  if (!BASE64.test(saltPart) || !BASE64.test(keyPart)) {
    return null;
  }
  const salt = Buffer.from(saltPart, 'base64');
  const key = Buffer.from(keyPart, 'base64');
  if (salt.length < SALT_BYTES || key.length < KEY_BYTES || key.length > 128) {
    return null;
  }

  return { N, r, p, salt, key };
};

export const hashLockPassword = async (password: string): Promise<string> => {
  if (typeof password !== 'string' || password === '') {
    throw new TypeError('The lock password must be a non-empty string');
  }

  const salt = randomBytes(SALT_BYTES);
  const key = await deriveKey(password, salt, LOCK_PASSWORD_PARAMS, KEY_BYTES);
  const { N, r, p } = LOCK_PASSWORD_PARAMS;

  return [
    LOCK_PASSWORD_SCHEME,
    N,
    r,
    p,
    salt.toString('base64'),
    key.toString('base64'),
  ].join('$');
};

const isWeakerThanCurrent = ({ N, r, p }: ScryptParams): boolean =>
  N < LOCK_PASSWORD_PARAMS.N ||
  r < LOCK_PASSWORD_PARAMS.r ||
  p < LOCK_PASSWORD_PARAMS.p;

// Legacy format: base64(SHA-256(password)), no salt.
const verifyLegacyHash = (password: string, stored: string): boolean => {
  if (!BASE64.test(stored)) {
    return false;
  }
  const expected = Buffer.from(stored, 'base64');
  const actual = createHash('sha256').update(password).digest();

  return expected.length === actual.length && timingSafeEqual(expected, actual);
};

export const verifyLockPassword = async (
  password: unknown,
  stored: unknown,
): Promise<LockPasswordVerification> => {
  const invalid = { valid: false, needsRehash: false };

  if (typeof password !== 'string' || typeof stored !== 'string') {
    return invalid;
  }
  // An empty stored value never unlocks (unchanged from earlier versions).
  if (stored === '') {
    return invalid;
  }

  if (isScryptHash(stored)) {
    const parsed = parseScryptHash(stored);
    if (!parsed) {
      return invalid;
    }

    const { salt, key, ...params } = parsed;
    let derived: Buffer;
    try {
      derived = await deriveKey(password, salt, params, key.length);
    } catch {
      return invalid;
    }

    const valid = timingSafeEqual(derived, key);
    return { valid, needsRehash: valid && isWeakerThanCurrent(params) };
  }

  const valid = verifyLegacyHash(password, stored);
  return { valid, needsRehash: valid };
};

/**
 * Replaces the stored lock password in an app settings object before it is
 * sent to a renderer.
 */
export const redactLockPassword = <T extends object>(appSettings: T): T => {
  if (!appSettings || !Object.hasOwn(appSettings, 'lockedPassword')) {
    return appSettings;
  }
  const stored = (appSettings as { lockedPassword?: unknown }).lockedPassword;

  return {
    ...appSettings,
    lockedPassword:
      typeof stored === 'string' && stored !== '' ? LOCK_PASSWORD_REDACTED : '',
  };
};

/**
 * Drops the lock password from an app settings update coming from a renderer:
 * only the dedicated lock password IPC handler may write it.
 */
export const withoutLockPassword = <T extends object>(appSettings: T): T => {
  if (!appSettings || !Object.hasOwn(appSettings, 'lockedPassword')) {
    return appSettings;
  }
  const rest = { ...appSettings } as T & { lockedPassword?: unknown };
  delete rest.lockedPassword;

  return rest;
};
