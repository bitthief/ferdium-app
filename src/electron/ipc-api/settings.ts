import { type BrowserWindow, type Settings, ipcMain } from 'electron';
import {
  redactLockPassword,
  withoutLockPassword,
} from '../../helpers/lock-password-helpers';

export default (params: { mainWindow: BrowserWindow; settings: Settings }) => {
  ipcMain.on('getAppSettings', (_event, type) => {
    const data = params.settings[type].allSerialized;
    params.mainWindow.webContents.send('appSettings', {
      type,
      // The lock password hash stays in the main process (see lockPassword.ts).
      data: type === 'app' ? redactLockPassword(data) : data,
    });
  });

  ipcMain.on('updateAppSettings', (_event, args) => {
    params.settings[args.type].set(
      args.type === 'app' ? withoutLockPassword(args.data) : args.data,
    );
  });
};
