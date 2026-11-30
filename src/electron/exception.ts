import { createUncaughtHandler, guardStream } from './streamGuard';

// A failed write to stdout or stderr (a pipe whose reader ended, a console that
// closed) must not become an uncaught exception that is then logged to the
// same stream, again and again
// (see streamGuard.ts). This module is imported first in src/index.ts, before
// anything in the main process logs.
for (const name of ['stdout', 'stderr'] as const) {
  try {
    guardStream(process[name]);
  } catch {
    // A stream that cannot even be opened is never written to either
  }
}

process.on(
  'uncaughtException',
  createUncaughtHandler(error => {
    // handle the error safely
    console.error(error);
  }),
);
