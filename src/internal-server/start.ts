/*
|--------------------------------------------------------------------------
| Http server
|--------------------------------------------------------------------------
|
| This file bootstraps Adonisjs to start the HTTP server. You are free to
| customize the process of booting the http server.
|
| """ Loading ace commands """
|     At times you may want to load ace commands when starting the HTTP server.
|     Same can be done by chaining `loadCommands()` method after
|
| """ Preloading files """
|     Also you can preload files by calling `preLoad('path/to/file')` method.
|     Make sure to pass a relative path from the project root.
*/

import { join } from 'node:path';
import fold from '@adonisjs/fold';
import { Ignitor, hooks } from '@adonisjs/ignitor';
import { chmod, readFile, stat, writeFile } from 'fs-extra';
import { LOCAL_HOSTNAME } from '../config';
import { isWindows } from '../environment';

process.env.ENV_PATH = join(__dirname, 'env.ini');

async function ensureDB(dbPath: string): Promise<void> {
  try {
    await stat(dbPath);
  } catch {
    // Database does not exist.
    // Manually copy file
    // We can't use copyFile here as it will cause the file to be readonly on Windows
    const dbTemplatePath = join(__dirname, 'database', 'template.sqlite');
    const dbTemplate = await readFile(dbTemplatePath);
    await writeFile(dbPath, dbTemplate);

    // Change permissions to ensure to file is not read-only
    if (isWindows) {
      const stats = await stat(dbPath);
      // eslint-disable-next-line no-bitwise
      await chmod(dbPath, stats.mode | 146);
    }
  }
}

let started = false;

/**
 * Stops the HTTP server and closes the database; it returns once the database
 * is closed. Requests in flight may finish, idle connections are dropped; the
 * caller bounds the wait.
 */
export const stopServer = async (): Promise<void> => {
  if (!started) {
    return;
  }
  started = false;

  const httpServer = fold.ioc.use('Adonis/Src/Server').getInstance();
  await new Promise<void>(resolve => {
    httpServer.close(() => resolve());
    httpServer.closeIdleConnections();
  });
  // Closes every connection of the pool (the sqlite file handle). The
  // manager's own close() does the same but drops the promises, so each
  // connection is taken out of the pool and closed here, and waited for.
  const pool: Record<string, { close: () => Promise<void> }> = fold.ioc.use(
    'Adonis/Src/Database',
  )._connectionPools;
  await Promise.all(
    Object.keys(pool).map(name => {
      const connection = pool[name];
      Reflect.deleteProperty(pool, name);
      return connection.close();
    }),
  );
};

export const server = async (userPath: string, port: number, token: string) => {
  const dbPath = join(userPath, 'server.sqlite');
  await ensureDB(dbPath);

  // Note: These env vars are used by adonis as env vars
  process.env.DB_PATH = dbPath;
  process.env.USER_PATH = userPath;
  process.env.HOST = LOCAL_HOSTNAME;
  process.env.PORT = port.toString();
  process.env.FERDIUM_LOCAL_TOKEN = token;

  // The framework ends the process on SIGTERM as soon as its HTTP server has
  // closed. The app has its own shutdown (see stopServer), so the handlers the
  // framework adds are taken off again once the server runs.
  const signalHandlers = new Set(process.listeners('SIGTERM'));

  return new Promise<void>((resolve, reject) => {
    let returned = false;
    hooks.after.httpServer(() => {
      for (const handler of process.listeners('SIGTERM')) {
        if (!signalHandlers.has(handler)) {
          process.removeListener('SIGTERM', handler);
        }
      }
      started = true;
      if (!returned) {
        resolve();
        returned = true;
      }
    });
    new Ignitor(fold)
      .appRoot(__dirname)
      .fireHttpServer()
      .catch(error => {
        console.error(error);
        if (!returned) {
          returned = true;
          reject(error);
        }
      });
  });
};
