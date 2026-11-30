/**
 * One way out of the app, whatever asks for it: `--quit` from a second
 * launch, the operating system ending the session, a termination signal, a
 * close message sent to the window from outside, or the user's own quit.
 *
 * Nothing here imports Electron, so the logic can be tested on its own;
 * `src/index.ts` supplies the steps.
 */

export const QUIT_SWITCH = '--quit';

export const hasQuitSwitch = (argv: readonly string[]): boolean =>
  argv.includes(QUIT_SWITCH);

export type ShutdownState = 'idle' | 'flushing' | 'done';

type Step = () => unknown;

export interface ShutdownOptions {
  /** Steps that finish before `run` returns (what must not be lost). */
  flushSync: Step[];
  /** Steps that may take time; together they get `timeoutMs`. */
  flushAsync: Step[];
  timeoutMs: number;
  /**
   * Called when the steps are done or the time is up, and again for every
   * request that comes after that.
   */
  quit: (reason: string) => void;
  /**
   * The hard bound: armed when the shutdown starts, `exit` is called when the
   * process is still there `exitAfterMs` later, whatever hangs (a step, the
   * quit itself, a window that does not close). Both or neither.
   */
  exitAfterMs?: number;
  exit?: () => void;
  log: (...args: unknown[]) => void;
}

export interface Shutdown {
  readonly state: ShutdownState;
  readonly reason: string | undefined;
  /**
   * Starts the shutdown. A call while it is under way returns the same
   * promise. A call after it is through means the app is still there (its
   * quit was cancelled): the steps are not repeated, `quit` is called again.
   */
  run: (reason: string) => Promise<void>;
}

export const createShutdown = (options: ShutdownOptions): Shutdown => {
  const { log } = options;
  let state: ShutdownState = 'idle';
  let reason: string | undefined;
  let pending: Promise<void> | undefined;

  const run = (why: string): Promise<void> => {
    if (state === 'done') {
      log('Shutdown requested again:', why);
      options.quit(why);
      return Promise.resolve();
    }
    if (pending) {
      return pending;
    }
    state = 'flushing';
    reason = why;
    log('Shutdown requested:', why);

    const { exit, exitAfterMs } = options;
    if (exit && exitAfterMs !== undefined) {
      setTimeout(() => {
        log('Shutdown did not end the app in time, exiting');
        exit();
      }, exitAfterMs);
    }

    for (const step of options.flushSync) {
      try {
        step();
      } catch (error) {
        log('Shutdown step failed', error);
      }
    }

    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeUp = new Promise<void>(resolve => {
      timer = setTimeout(() => {
        log('Shutdown steps did not finish in time');
        resolve();
      }, options.timeoutMs);
    });
    const steps = Promise.all(
      options.flushAsync.map(async step => {
        try {
          await step();
        } catch (error) {
          log('Shutdown step failed', error);
        }
      }),
    );

    pending = Promise.race([steps, timeUp]).then(() => {
      clearTimeout(timer);
      state = 'done';
      options.quit(why);
    });
    return pending;
  };

  return {
    get state() {
      return state;
    },
    get reason() {
      return reason;
    },
    run,
  };
};

// Windows messages (winuser.h)
export const WM_CLOSE = 0x00_10;
export const WM_SYSCOMMAND = 0x01_12;
const SC_CLOSE = 0xf0_60;

/**
 * Tells a close the user asked for from a close that was sent to the window
 * from outside (Windows only).
 *
 * The close button of the window and the menu close the window from inside
 * the app: no WM_CLOSE reaches the window. Alt+F4 and the close of the taskbar
 * go through the system command SC_CLOSE, which is followed by WM_CLOSE.
 * `taskkill` without /F and "End task" of the Task Manager post WM_CLOSE
 * alone: a WM_CLOSE that no SC_CLOSE announced is a request to end the app.
 */
export const createCloseOrigin = (
  now: () => number = Date.now,
  windowMs = 2000,
) => {
  let systemCloseAt = Number.NEGATIVE_INFINITY;
  let external = false;

  return {
    /** WM_SYSCOMMAND with its wParam */
    systemCommand(wParam: number): void {
      // The four low bits of wParam are used by the system
      // eslint-disable-next-line no-bitwise
      if ((wParam & 0xff_f0) === SC_CLOSE) {
        systemCloseAt = now();
      }
    },
    /** WM_CLOSE */
    closeMessage(): void {
      external = now() - systemCloseAt > windowMs;
      systemCloseAt = Number.NEGATIVE_INFINITY;
    },
    /** Asked once per `close` event: was this close sent from outside? */
    consumeExternal(): boolean {
      const result = external;
      external = false;
      return result;
    },
  };
};
