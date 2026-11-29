import { type BrowserWindow, type IpcMainInvokeEvent, ipcMain } from 'electron';
import {
  LOCK_PASSWORD_SET,
  LOCK_PASSWORD_VERIFY,
  hashLockPassword,
  verifyLockPassword,
} from '../../helpers/lock-password-helpers';
import type Settings from '../Settings';

const debug = require('../../preload-safe-debug')(
  'Ferdium:ipcApi:lockPassword',
);

export default (params: {
  mainWindow: BrowserWindow;
  settings: { app: Settings };
}) => {
  // Service webviews have Node in their preload and could reach ipcRenderer;
  // only the app's own window may check or change the lock password.
  const isFromMainWindow = (event: IpcMainInvokeEvent): boolean =>
    !params.mainWindow.isDestroyed() &&
    event.sender === params.mainWindow.webContents;

  ipcMain.handle(LOCK_PASSWORD_VERIFY, async (event, password: unknown) => {
    if (!isFromMainWindow(event)) {
      debug('Rejected lock password check from another web contents');
      return false;
    }

    const stored = params.settings.app.get('lockedPassword');
    const { valid, needsRehash } = await verifyLockPassword(password, stored);

    if (valid && needsRehash && typeof password === 'string') {
      try {
        params.settings.app.set({
          lockedPassword: await hashLockPassword(password),
        });
        debug('Upgraded the stored lock password hash');
      } catch (error) {
        debug('Could not upgrade the stored lock password hash', error);
      }
    }

    return valid;
  });

  ipcMain.handle(LOCK_PASSWORD_SET, async (event, password: unknown) => {
    if (!isFromMainWindow(event)) {
      debug('Rejected lock password change from another web contents');
      return false;
    }
    if (typeof password !== 'string' || password === '') {
      return false;
    }

    params.settings.app.set({
      lockedPassword: await hashLockPassword(password),
    });
    return true;
  });
};
