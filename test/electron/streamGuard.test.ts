/* eslint-disable max-classes-per-file */
import { EventEmitter } from 'node:events';
import { Console } from 'node:console';
import { Writable } from 'node:stream';
import {
  createUncaughtHandler,
  guardStream,
} from '../../src/electron/streamGuard';

// A stream whose console has gone, as process.stdout / process.stderr are
// then: every write fails, the error arrives after the write returned, and the
// stream takes the next write again (it does not end itself like a plain
// Writable would)
// eslint-disable-next-line unicorn/prefer-event-target
class DeadConsoleStream extends EventEmitter {
  attempts = 0;

  // EPIPE: a pipe whose reader is gone (a script that started the app and
  // ended); EOF and ERR_STREAM_DESTROYED come the same way
  constructor(readonly code = 'EPIPE') {
    super();
  }

  // Read by node:console after a failed write
  _writableState = { errorEmitted: false };

  write(_chunk: unknown, ...rest: unknown[]): boolean {
    this.attempts += 1;
    const callback = rest.find(arg => typeof arg === 'function') as
      | ((error: Error) => void)
      | undefined;
    const error = Object.assign(new Error(`write ${this.code}`), {
      code: this.code,
    });
    process.nextTick(() => {
      this.emit('error', error);
      callback?.(error);
    });
    return false;
  }
}

const settle = () =>
  new Promise<void>(resolve => {
    setImmediate(resolve);
  });

// A plain emitter standing in for process.stdout / process.stderr
// eslint-disable-next-line unicorn/prefer-event-target
class FakeStdStream extends EventEmitter {
  written: string[] = [];

  write(chunk: string): boolean {
    this.written.push(chunk);
    return true;
  }
}

describe('guardStream', () => {
  it('takes a failed write without an uncaught exception, then drops output', async () => {
    const stream = new DeadConsoleStream();
    const guard = guardStream(stream);
    const out = new Console({
      stdout: stream as unknown as NodeJS.WritableStream,
      stderr: stream as unknown as NodeJS.WritableStream,
    });

    expect(guard.isDead).toBe(false);
    out.error(new Error('first'));
    await settle();
    expect(guard.isDead).toBe(true);
    expect(stream.attempts).toBe(1);

    // What the uncaught exception handler did in the loop: log again
    for (let i = 0; i < 100; i += 1) {
      out.error(new Error(`again ${i}`));
    }
    await settle();
    expect(stream.attempts).toBe(1);
  });

  it.each(['EPIPE', 'EOF', 'ERR_STREAM_DESTROYED', 'EINVAL'])(
    'takes an asynchronous %s on a pipe once, then drops output',
    async code => {
      const stream = new DeadConsoleStream(code);
      const guard = guardStream(stream);
      stream.write('first');
      await settle();
      expect(guard.isDead).toBe(true);
      for (let i = 0; i < 10; i += 1) {
        stream.write('again');
      }
      await settle();
      expect(stream.attempts).toBe(1);
    },
  );

  it('calls back a dropped write without an error', async () => {
    const stream = new DeadConsoleStream();
    guardStream(stream);
    stream.write('x');
    await settle();

    const callback = jest.fn();
    expect(stream.write('y', callback)).toBe(true);
    await settle();
    expect(callback).toHaveBeenCalledWith(null);
    expect(stream.attempts).toBe(1);
  });

  it('takes a write that throws at once', () => {
    const stream = new FakeStdStream();
    stream.write = () => {
      throw new Error('EBADF');
    };
    const guard = guardStream(stream);
    expect(() => stream.write('x')).not.toThrow();
    expect(guard.isDead).toBe(true);
  });

  it('leaves a working stream alone', async () => {
    const chunks: string[] = [];
    const stream = new Writable({
      write(chunk, _encoding, callback) {
        chunks.push(String(chunk));
        callback();
      },
    });
    const guard = guardStream(stream);
    stream.write('a');
    stream.write('b');
    await settle();
    expect(chunks).toStrictEqual(['a', 'b']);
    expect(guard.isDead).toBe(false);
  });
});

describe('createUncaughtHandler', () => {
  it('does not report again what its own report raised', () => {
    const reported: unknown[] = [];
    const handler = createUncaughtHandler(error => {
      reported.push(error);
      handler(new Error('raised while reporting'));
    });
    handler(new Error('first'));
    expect(reported).toHaveLength(1);
  });

  it('never throws, and reports the next exception again', () => {
    const report = jest.fn(() => {
      throw new Error('console gone');
    });
    const handler = createUncaughtHandler(report);
    expect(() => handler(new Error('a'))).not.toThrow();
    expect(() => handler(new Error('b'))).not.toThrow();
    expect(report).toHaveBeenCalledTimes(2);
  });
});

describe('the main process exception module', () => {
  const originalStdout = Object.getOwnPropertyDescriptor(process, 'stdout')!;
  const originalStderr = Object.getOwnPropertyDescriptor(process, 'stderr')!;

  afterEach(() => {
    Object.defineProperty(process, 'stdout', originalStdout);
    Object.defineProperty(process, 'stderr', originalStderr);
  });

  it('guards stdout and stderr before anything logs', () => {
    const stdout = new FakeStdStream();
    const stderr = new FakeStdStream();
    Object.defineProperty(process, 'stdout', {
      value: stdout,
      configurable: true,
    });
    Object.defineProperty(process, 'stderr', {
      value: stderr,
      configurable: true,
    });
    const before = process.listeners('uncaughtException');

    try {
      jest.isolateModules(() => {
        // eslint-disable-next-line global-require
        require('../../src/electron/exception');
      });

      // A stream error with nobody listening would throw here
      expect(() =>
        stderr.emit('error', new Error('write EINVAL')),
      ).not.toThrow();
      expect(() =>
        stdout.emit('error', new Error('write EPIPE')),
      ).not.toThrow();

      stderr.write('dropped');
      stdout.write('dropped');
      expect(stderr.written).toStrictEqual([]);
      expect(stdout.written).toStrictEqual([]);
    } finally {
      for (const listener of process.listeners('uncaughtException')) {
        if (!before.includes(listener)) {
          process.removeListener('uncaughtException', listener);
        }
      }
    }
  });
});
