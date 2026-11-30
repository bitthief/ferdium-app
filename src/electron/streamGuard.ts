/**
 * Keeps the main process from looping on an output that is gone.
 *
 * Started by a script whose output is a pipe (a logon script, `wsb exec`)
 * that ends, or from a console that closes, the main process still holds its
 * stdout and stderr, and every write to them fails (EPIPE, EOF,
 * ERR_STREAM_DESTROYED). Node reports such a failure asynchronously as an
 * 'error' event on the stream; with no
 * listener that becomes an uncaught exception, whose handler logs it with
 * console.error, which writes to the same dead stream and fails again: the
 * main process spins at a full core and has no time for the window, its menus
 * or a quit.
 *
 * Nothing here imports Electron, so it can be tested on its own;
 * src/electron/exception.ts applies it.
 */

type WriteCallback = (error?: Error | null) => void;

export interface GuardableStream {
  on(event: 'error', listener: (error: unknown) => void): unknown;
  write: (...args: any[]) => boolean;
}

export interface StreamGuard {
  /** True once a write to the stream has failed: output to it is dropped. */
  readonly isDead: boolean;
}

/**
 * Takes the write errors of `stream` (an 'error' listener, so none of them can
 * become an uncaught exception) and, after the first one, drops whatever is
 * written to it. Its callers (console, loggers) are told the write went
 * through; the stream is never written to again.
 */
export const guardStream = (stream: GuardableStream): StreamGuard => {
  let dead = false;
  const write = stream.write.bind(stream);

  stream.on('error', () => {
    dead = true;
  });

  // eslint-disable-next-line no-param-reassign
  stream.write = (...args: any[]): boolean => {
    if (!dead) {
      try {
        return write(...args);
      } catch {
        dead = true;
      }
    }
    const callback = args.find(
      (arg): arg is WriteCallback => typeof arg === 'function',
    );
    if (callback) {
      queueMicrotask(() => callback(null));
    }
    return true;
  };

  return {
    get isDead() {
      return dead;
    },
  };
};

/**
 * An uncaught exception handler that reports through `report` and cannot
 * recurse: an exception raised while it reports (by the report itself) is
 * dropped instead of reported again.
 */
export const createUncaughtHandler = (
  report: (error: unknown) => void,
): ((error: unknown) => void) => {
  let reporting = false;
  return (error: unknown): void => {
    if (reporting) {
      return;
    }
    reporting = true;
    try {
      report(error);
    } catch {
      // Nothing is left to report it with
    } finally {
      reporting = false;
    }
  };
};
