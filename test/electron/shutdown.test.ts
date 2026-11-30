import {
  WM_CLOSE,
  WM_SYSCOMMAND,
  createCloseOrigin,
  createShutdown,
  hasQuitSwitch,
} from '../../src/electron/shutdown';

describe('hasQuitSwitch', () => {
  it('finds --quit among the arguments', () => {
    expect(hasQuitSwitch(['Ferdium.exe', '--quit'])).toBe(true);
    expect(hasQuitSwitch(['Ferdium.exe', '--reset-window'])).toBe(false);
    expect(hasQuitSwitch(['Ferdium.exe', '--quit-later'])).toBe(false);
  });
});

describe('createShutdown', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('runs the synchronous steps before it returns, then the others, then quits', async () => {
    const calls: string[] = [];
    const shutdown = createShutdown({
      flushSync: [() => calls.push('sync')],
      flushAsync: [
        async () => {
          await Promise.resolve();
          calls.push('async');
        },
      ],
      timeoutMs: 3000,
      quit: reason => calls.push(`quit:${reason}`),
      log: jest.fn(),
    });

    expect(shutdown.state).toBe('idle');
    const done = shutdown.run('quit-switch');
    expect(calls).toStrictEqual(['sync']);
    expect(shutdown.state).toBe('flushing');

    await done;
    expect(calls).toStrictEqual(['sync', 'async', 'quit:quit-switch']);
    expect(shutdown.state).toBe('done');
    expect(shutdown.reason).toBe('quit-switch');
  });

  it('runs once, whatever asks again', async () => {
    const flush = jest.fn();
    const quit = jest.fn();
    const shutdown = createShutdown({
      flushSync: [flush],
      flushAsync: [flush],
      timeoutMs: 3000,
      quit,
      log: jest.fn(),
    });

    const first = shutdown.run('SIGTERM');
    const second = shutdown.run('session-end');
    expect(second).toBe(first);
    await first;

    expect(flush).toHaveBeenCalledTimes(2);
    expect(quit).toHaveBeenCalledTimes(1);
    expect(quit).toHaveBeenCalledWith('SIGTERM');
    expect(shutdown.reason).toBe('SIGTERM');
  });

  it('quits again, without the steps, when asked after it is through', async () => {
    const flush = jest.fn();
    const quit = jest.fn();
    const shutdown = createShutdown({
      flushSync: [flush],
      flushAsync: [flush],
      timeoutMs: 3000,
      quit,
      log: jest.fn(),
    });

    await shutdown.run('quit');
    expect(quit).toHaveBeenCalledTimes(1);

    // The quit was cancelled and the app is still there
    await shutdown.run('quit-switch');
    await shutdown.run('SIGTERM');

    expect(flush).toHaveBeenCalledTimes(2);
    expect(quit).toHaveBeenCalledTimes(3);
    expect(quit).toHaveBeenNthCalledWith(2, 'quit-switch');
    expect(quit).toHaveBeenNthCalledWith(3, 'SIGTERM');
    expect(shutdown.state).toBe('done');
    expect(shutdown.reason).toBe('quit');
  });

  it('does not quit again while the steps are under way', async () => {
    const quit = jest.fn();
    const shutdown = createShutdown({
      flushSync: [],
      flushAsync: [() => Promise.resolve()],
      timeoutMs: 3000,
      quit,
      log: jest.fn(),
    });

    const first = shutdown.run('quit');
    shutdown.run('quit-switch');
    expect(quit).not.toHaveBeenCalled();

    await first;
    expect(quit).toHaveBeenCalledTimes(1);
  });

  it('quits when a step fails', async () => {
    const quit = jest.fn();
    const after = jest.fn();
    const shutdown = createShutdown({
      flushSync: [
        () => {
          throw new Error('disk full');
        },
        after,
      ],
      flushAsync: [() => Promise.reject(new Error('server gone'))],
      timeoutMs: 3000,
      quit,
      log: jest.fn(),
    });

    await shutdown.run('quit');

    expect(after).toHaveBeenCalledTimes(1);
    expect(quit).toHaveBeenCalledTimes(1);
  });

  it('quits when a step never finishes', async () => {
    const quit = jest.fn();
    const shutdown = createShutdown({
      flushSync: [],
      flushAsync: [() => new Promise<void>(() => {})],
      timeoutMs: 3000,
      quit,
      log: jest.fn(),
    });

    const done = shutdown.run('session-end');
    await Promise.resolve();
    expect(quit).not.toHaveBeenCalled();

    jest.advanceTimersByTime(3000);
    await done;

    expect(quit).toHaveBeenCalledTimes(1);
    expect(shutdown.state).toBe('done');
  });

  it('exits at the hard bound when the quit does not end the app', async () => {
    const exit = jest.fn();
    // The app's quit does nothing visible here: a window that does not close
    const quit = jest.fn();
    const shutdown = createShutdown({
      flushSync: [],
      flushAsync: [() => new Promise<void>(() => {})],
      timeoutMs: 3000,
      quit,
      exitAfterMs: 8000,
      exit,
      log: jest.fn(),
    });

    const done = shutdown.run('quit');
    jest.advanceTimersByTime(3000);
    await done;
    expect(quit).toHaveBeenCalledTimes(1);
    expect(exit).not.toHaveBeenCalled();

    jest.advanceTimersByTime(4999);
    expect(exit).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1);
    expect(exit).toHaveBeenCalledTimes(1);
  });

  it('arms the hard bound once, at the start, for every way out', async () => {
    const exit = jest.fn();
    const shutdown = createShutdown({
      flushSync: [],
      flushAsync: [],
      timeoutMs: 3000,
      quit: jest.fn(),
      exitAfterMs: 8000,
      exit,
      log: jest.fn(),
    });

    await shutdown.run('quit');
    jest.advanceTimersByTime(6000);
    // Asked again after it is through: no second, later deadline
    await shutdown.run('quit-switch');
    jest.advanceTimersByTime(2000);
    expect(exit).toHaveBeenCalledTimes(1);
    jest.advanceTimersByTime(60_000);
    expect(exit).toHaveBeenCalledTimes(1);
  });

  it('has no deadline unless one is given', async () => {
    const shutdown = createShutdown({
      flushSync: [],
      flushAsync: [],
      timeoutMs: 3000,
      quit: jest.fn(),
      log: jest.fn(),
    });
    await shutdown.run('quit');
    expect(jest.getTimerCount()).toBe(0);
  });
});

describe('createCloseOrigin', () => {
  const SC_CLOSE = 0xf0_60;
  const SC_MINIMIZE = 0xf0_20;

  it('uses the message numbers of winuser.h', () => {
    expect(WM_CLOSE).toBe(16);
    expect(WM_SYSCOMMAND).toBe(274);
  });

  it('takes a close without any window message as the user closing the window', () => {
    const origin = createCloseOrigin(() => 0);
    expect(origin.consumeExternal()).toBe(false);
  });

  it('takes a bare WM_CLOSE as sent from outside, once', () => {
    const origin = createCloseOrigin(() => 0);
    origin.closeMessage();
    expect(origin.consumeExternal()).toBe(true);
    expect(origin.consumeExternal()).toBe(false);
  });

  it('takes WM_CLOSE after the system close command as the user', () => {
    let time = 1000;
    const origin = createCloseOrigin(() => time);
    // The low bits carry extra information (here: chosen with the mouse)
    origin.systemCommand(SC_CLOSE + 2);
    time += 5;
    origin.closeMessage();
    expect(origin.consumeExternal()).toBe(false);

    // The announcement covers one close only
    time += 5;
    origin.closeMessage();
    expect(origin.consumeExternal()).toBe(true);
  });

  it('ignores other system commands and stale ones', () => {
    let time = 1000;
    const origin = createCloseOrigin(() => time);
    origin.systemCommand(SC_MINIMIZE);
    origin.closeMessage();
    expect(origin.consumeExternal()).toBe(true);

    origin.systemCommand(SC_CLOSE);
    time += 60_000;
    origin.closeMessage();
    expect(origin.consumeExternal()).toBe(true);
  });
});
