/* eslint-disable import/first */

// First of all: console output and uncaught exceptions are made safe for a
// console that has gone away (see src/electron/streamGuard.ts)
import './electron/exception';
import { EventEmitter } from 'node:events';
import { join } from 'node:path';
import {
  BrowserWindow,
  type Session,
  app,
  desktopCapturer,
  dialog,
  globalShortcut,
  ipcMain,
  screen,
  session,
} from 'electron';

import { initialize } from 'electron-react-titlebar/main';
import { setupWebAuthn } from 'electron-webauthn-linux';
import windowStateKeeper from 'electron-window-state';
import {
  emptyDirSync,
  ensureFileSync,
  readJsonSync,
  writeJsonSync,
} from 'fs-extra';
import { debounce } from 'lodash';
import minimist from 'minimist';
import ms from 'ms';
import { enableWebContents, initializeRemote } from './electron-util';
import enforceMacOSAppLocation from './enforce-macos-app-location';

initializeRemote();

import { DEFAULT_APP_SETTINGS, DEFAULT_SHORTCUTS } from './config';

import { altKey, isLinux, isMac, isWindows } from './environment';
import {
  isDevMode,
  protocolClient,
  userDataPath,
  userDataRecipesPath,
} from './environment-remote';
import { APP_ID } from './fork-identity';
import { ifUndefined } from './jsUtils';

import Settings from './electron/Settings';
import handleDeepLink, { getDeepLinkFromArgs } from './electron/deepLinking';
// eslint-disable-next-line import/no-cycle
import ipcApi from './electron/ipc-api';
import { stopLocalServer } from './electron/ipc-api/localServer';
import { commandLineSwitchesToAppend } from './electron/gpuSwitches';
import { installPermissionHandlers } from './electron/permissionHandlers';
import { popupWindowOptions } from './electron/popupWindowOptions';
import {
  WM_CLOSE,
  WM_SYSCOMMAND,
  createCloseOrigin,
  createShutdown,
  hasQuitSwitch,
} from './electron/shutdown';
import {
  hardenWebviewAttach,
  isAllowedMainWindowNavigation,
  isAllowedPopupUrl,
  isBlockedServiceNavigation,
} from './electron/webviewGuards';
import isPositionValid, {
  defaultWindowBounds,
  maximizedStateAfterMinimize,
  resolveWindowBounds,
} from './electron/windowUtils';
import { mainIpcHandler as basicAuthHandler } from './features/basicAuth';
import DBus from './lib/DBus';
import TrayIcon from './lib/Tray';

import { asarPath } from './helpers/asar-helpers';
import { checkIfCertIsPresent } from './helpers/certs-helpers';
import { translateTo } from './helpers/translation-helpers';
import { isValidExternalURL, openExternalUrl } from './helpers/url-helpers';
import userAgent from './helpers/userAgent-helpers';
import generatedTranslations from './i18n/translations';
import { darkThemeGrayDarkest } from './themes/legacy';

const debug = require('./preload-safe-debug')('Ferdium:App');

// `--quit` is a message for a running instance (see the second-instance
// handler): this process only delivers it. Asking for the single instance lock
// hands the arguments to the instance that holds it; when nothing holds it,
// nothing runs and there is nothing to quit. Either way this process ends here
// with code 0, before it reads or writes the profile.
if (hasQuitSwitch(process.argv)) {
  app.requestSingleInstanceLock();
  app.exit(0);
}

// Globally set useragent to fix user agent override in service workers
debug('Set userAgent to ', userAgent());
app.userAgentFallback = userAgent();

// Keep a global reference of the window object, if you don't, the window will
// be closed automatically when the JavaScript object is garbage collected.
let mainWindow: BrowserWindow | undefined;
let mainWindowState: windowStateKeeper.State | undefined;
let willQuitApp = false;
let overrideAppQuitForUpdate = false;

// The size of the main window can never go below this
const MAIN_WINDOW_MINIMUM = { width: 600, height: 500 };

// Window state is written this long after the last move or resize
const WINDOW_STATE_SAVE_DELAY = ms('1s');
// Time the shutdown gives the steps that take time (server, sessions)
const SHUTDOWN_FLUSH_TIMEOUT = ms('3s');
// Time the app gets to quit by itself once the steps are through; the process
// exits at the latest this long after the steps' own time, whatever the
// shutdown is waiting for (SHUTDOWN_FLUSH_TIMEOUT + SHUTDOWN_EXIT_TIMEOUT from
// the start of the shutdown, for every way out)
const SHUTDOWN_EXIT_TIMEOUT = ms('5s');

// Every session the app created: their cookies and storage are flushed at
// shutdown
const knownSessions = new Set<Session>();

const saveWindowState = (): void => {
  if (
    mainWindowState &&
    mainWindow &&
    !mainWindow.isDestroyed() &&
    // A minimized window reports neither its bounds nor whether it was maximized
    !mainWindow.isMinimized()
  ) {
    mainWindowState.saveState(mainWindow);
  }
};
const saveWindowStateSoon = debounce(saveWindowState, WINDOW_STATE_SAVE_DELAY);

const flushSessions = async (): Promise<void> => {
  await Promise.all(
    [...knownSessions].map(async knownSession => {
      knownSession.flushStorageData();
      await knownSession.cookies.flushStore();
    }),
  );
};

// The one way out (src/electron/shutdown.ts). Settings are written when they
// change (src/electron/Settings.ts), so what is left in memory is the window
// state, the internal server with its database and what the sessions have not
// written yet.
const shutdown = createShutdown({
  flushSync: [
    () => {
      saveWindowStateSoon.cancel();
      saveWindowState();
    },
  ],
  flushAsync: [stopLocalServer, flushSessions],
  timeoutMs: SHUTDOWN_FLUSH_TIMEOUT,
  // Also called for a request that comes after the shutdown is through (the
  // quit was cancelled and the app is still there)
  quit: () => {
    willQuitApp = true;
    app.quit();
  },
  // Armed when the shutdown starts, for the user's own quit as well: the
  // window state is written before that and the server and sessions get
  // their time first, so what is cut off here is only a hang
  exitAfterMs: SHUTDOWN_FLUSH_TIMEOUT + SHUTDOWN_EXIT_TIMEOUT,
  exit: () => app.exit(0),
  log: debug,
});

// A shutdown the user did not ask for in the app (`--quit`, the end of the OS
// session, a signal, a close sent from outside) asks no question
const requestShutdown = (reason: string): void => {
  willQuitApp = true;
  shutdown.run(reason).catch(error => {
    console.error('Shutdown failed, exiting', error);
    app.exit(0);
  });
};

// Termination signals (SIGINT and SIGHUP also exist for a console on Windows)
for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) {
  process.on(signal, () => requestShutdown(signal));
}

// eslint-disable-next-line unicorn/prefer-event-target
export const appEvents = new EventEmitter();

// Register methods to be called once the window has been loaded.
let onDidLoadFns: any[] | null = [];

const onDidLoad = (fn: {
  (window: BrowserWindow): void;
  (window: BrowserWindow): void;
  (window: BrowserWindow): void;
  (arg0: BrowserWindow): void;
}): void => {
  if (onDidLoadFns) {
    onDidLoadFns.push(fn);
  } else if (mainWindow) {
    fn(mainWindow);
  }
};

// Ensure that the recipe directory exists
emptyDirSync(userDataRecipesPath('temp'));
ensureFileSync(userDataPath('window-state.json'));

// Set App ID for Windows
if (isWindows) {
  app.setAppUserModelId(APP_ID);
}

// Initialize Settings
const settings = new Settings('app', DEFAULT_APP_SETTINGS);
const proxySettings = new Settings('proxy');
const shortcutSettings = new Settings('shortcuts', DEFAULT_SHORTCUTS);

const retrieveSettingValue = (key: string, defaultValue: boolean | string) =>
  ifUndefined<boolean | string>(settings.get(key), defaultValue);

const normalizeAppSettings = (): void => {
  if (isMac || settings.get('enableSystemTray') !== false) {
    return;
  }

  const normalizedSettings: Partial<typeof DEFAULT_APP_SETTINGS> = {};

  if (settings.get('runInBackground') !== false) {
    normalizedSettings.runInBackground = false;
  }

  if (settings.get('startMinimized') !== false) {
    normalizedSettings.startMinimized = false;
  }

  if (settings.get('minimizeToSystemTray') !== false) {
    normalizedSettings.minimizeToSystemTray = false;
  }

  if (settings.get('closeToSystemTray') !== false) {
    normalizedSettings.closeToSystemTray = false;
  }

  if (Object.keys(normalizedSettings).length > 0) {
    debug(
      'Normalizing app settings for disabled system tray',
      normalizedSettings,
    );
    settings.set(normalizedSettings);
  }
};

normalizeAppSettings();

const liftSingleInstanceLock = retrieveSettingValue(
  'liftSingleInstanceLock',
  DEFAULT_APP_SETTINGS.liftSingleInstanceLock,
);

// Force single window. With the lock lifted every instance runs, but the lock
// is still asked for: the instance that holds it (the one started first) is
// the one a `--quit` reaches.
const gotTheLock = app.requestSingleInstanceLock() || liftSingleInstanceLock;
if (gotTheLock) {
  app.on('second-instance', (_event, argv) => {
    // `--quit` ends the app whatever the state of the window is: hidden, not
    // loaded yet or not created yet. Nothing may hold it up.
    if (hasQuitSwitch(argv)) {
      debug('Quitting Ferdium via Task');
      requestShutdown('quit-switch');
      return;
    }

    if (liftSingleInstanceLock) {
      // Another instance was started on purpose
      return;
    }

    // Someone tried to run a second instance, we should focus our window.
    if (mainWindow) {
      if (!mainWindow.isVisible()) {
        mainWindow.show();
      }
      if (mainWindow.isMinimized()) {
        mainWindow.restore();
      }
      mainWindow.focus();

      if (isWindows) {
        onDidLoad((window: BrowserWindow) => {
          // Keep only command line / deep linked arguments
          const deepLink = getDeepLinkFromArgs(argv);

          if (deepLink) {
            handleDeepLink(window, deepLink);
          }

          if (argv.includes('--reset-window')) {
            // Needs to be delayed to not interfere with mainWindow.restore();
            setTimeout(() => {
              debug('Resetting windows via Task');
              window.setBounds(
                defaultWindowBounds(
                  screen.getPrimaryDisplay().workArea,
                  MAIN_WINDOW_MINIMUM,
                ),
              );
            }, 1);
          }
        });
      }
    }
  });
} else {
  app.quit();
}

// Disable GPU acceleration
const isGPUAccelerationEnabled = Boolean(
  retrieveSettingValue(
    'enableGPUAcceleration',
    DEFAULT_APP_SETTINGS.enableGPUAcceleration,
  ),
);
if (!isGPUAccelerationEnabled) {
  debug('Disable GPU Acceleration');
  app.disableHardwareAcceleration();
}

// The fork's Chromium switches as the settings turn them on
// (src/electron/gpuSwitches.ts): the GPU ones only with hardware acceleration
// on, and never over a switch given on the command line
for (const name of commandLineSwitchesToAppend({
  hardwareAcceleration: isGPUAccelerationEnabled,
  isOn: setting =>
    Boolean(retrieveSettingValue(setting, DEFAULT_APP_SETTINGS[setting])),
  hasSwitch: switchName => app.commandLine.hasSwitch(switchName),
})) {
  app.commandLine.appendSwitch(name);
}

const webRTCIPHandlingPolicy = retrieveSettingValue(
  'webRTCIPHandlingPolicy',
  DEFAULT_APP_SETTINGS.webRTCIPHandlingPolicy,
) as
  | 'disable_non_proxied_udp'
  | 'default'
  | 'default_public_interface_only'
  | 'default_public_and_private_interfaces';

const createWindow = () => {
  // Without a saved state the window takes most of the primary display
  const defaultBounds = defaultWindowBounds(
    screen.getPrimaryDisplay().workArea,
    MAIN_WINDOW_MINIMUM,
  );

  // Remember window size
  const windowState = windowStateKeeper({
    defaultWidth: defaultBounds.width,
    defaultHeight: defaultBounds.height,
    maximize: true, // Automatically maximizes the window, if it was last closed maximized
    fullScreen: true, // Automatically restores the window to full screen, if it was last closed full screen
  });
  mainWindowState = windowState;

  // A state that is missing or lies outside every display gives the default
  const windowBounds = resolveWindowBounds(
    windowState,
    defaultBounds,
    isPositionValid,
  );
  if (windowBounds === defaultBounds) {
    debug('No usable window state, using the default window bounds');
  }

  // Create the browser window.
  const backgroundColor = retrieveSettingValue(
    'darkMode',
    DEFAULT_APP_SETTINGS.darkMode,
  )
    ? darkThemeGrayDarkest
    : (retrieveSettingValue(
        'accentColor',
        DEFAULT_APP_SETTINGS.accentColor,
      ) as string);

  const linuxMainWindowConf = {
    icon: asarPath(
      join(
        isDevMode ? `${__dirname}../src/` : __dirname,
        'assets/images/icons/256x256.png',
      ),
    ),
  };

  mainWindow = new BrowserWindow({
    ...windowBounds,
    minWidth: MAIN_WINDOW_MINIMUM.width,
    minHeight: MAIN_WINDOW_MINIMUM.height,
    show: false,
    titleBarStyle: isMac ? 'hidden' : 'default',
    frame: isLinux,
    backgroundColor,
    webPreferences: {
      spellcheck: retrieveSettingValue(
        'enableSpellchecking',
        DEFAULT_APP_SETTINGS.enableSpellchecking,
      ) as boolean,
      nodeIntegration: true,
      contextIsolation: false,
      webviewTag: true,
    },
    ...(isLinux ? linuxMainWindowConf : {}),
  });

  // @electron/remote is enabled for the main window and the service webviews
  // (whose recipe preload uses it), not for every window: popups, the process
  // manager and the WebAuthn dialog do not use it.
  enableWebContents(mainWindow.webContents);
  mainWindow.webContents.setWebRTCIPHandlingPolicy(webRTCIPHandlingPolicy);

  // Every <webview> is checked before it attaches: it must use one of the
  // app's own preload scripts and a web page as src, and the web preferences
  // no recipe needs relaxed are forced (see src/electron/webviewGuards.ts).
  mainWindow.webContents.on(
    'will-attach-webview',
    (event, webPreferences, params) => {
      const decision = hardenWebviewAttach(
        webPreferences as Record<string, any>,
        params,
        {
          appDirectory: __dirname,
          allowDisableWebSecurity: Boolean(
            retrieveSettingValue(
              'allowRecipesToDisableWebSecurity',
              DEFAULT_APP_SETTINGS.allowRecipesToDisableWebSecurity,
            ),
          ),
        },
      );
      if (!decision.allow) {
        console.error(
          'Refused to attach a webview:',
          decision.reason,
          params.src,
        );
        event.preventDefault();
      }
    },
  );

  // The main window has Node: it must never leave the app's own files.
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (isAllowedMainWindowNavigation(url, __dirname)) {
      return;
    }
    event.preventDefault();
    debug('Blocked main window navigation to', url);
    if (isValidExternalURL(url) && /^https?:/i.test(url)) {
      openExternalUrl(url);
    }
  });

  app.on('web-contents-created', (_e, contents) => {
    if (contents.getType() === 'webview') {
      enableWebContents(contents);

      contents.on('will-frame-navigate', details => {
        if (isBlockedServiceNavigation(details.url)) {
          debug('Blocked service navigation to', details.url);
          details.preventDefault();
        }
      });

      // Permission handlers on service webview sessions (once per session):
      // see src/electron/permissions.ts for what is allowed, asked or denied.
      installPermissionHandlers(contents.session, () => mainWindow);

      contents.setWindowOpenHandler(({ url, disposition, features }) => {
        // window.open() calls that ask for a window (a target name or window
        // features) arrive with the 'new-window' disposition. OAuth popups
        // (Google, Microsoft, etc.) need window.opener preserved so the parent
        // receives the postMessage callback that completes the flow, and Slack
        // renders its huddle / screen-share window into the popup's document
        // from the opener. Both need a real popup on the service's session,
        // and the page keeps the genuine WindowProxy (see windowOpenShim.ts).
        // The popup is a standalone window rather than a child of the main
        // window so it can be moved to another display, maximized or put in
        // fullscreen, and stays visible while Ferdium is hidden or minimized.
        // popupWindowOptions() keeps the page from controlling the window
        // through Electron options in the features string (Slack asks for
        // `show=no,alwaysOnTop=yes,...`, which would leave the huddle window
        // invisible).
        if (disposition === 'new-window' && isAllowedPopupUrl(url)) {
          return {
            action: 'allow',
            outlivesOpener: false,
            overrideBrowserWindowOptions: {
              ...popupWindowOptions(features, isPositionValid),
              webPreferences: isLinux
                ? {
                    session: contents.session,
                    preload: join(
                      __dirname,
                      'webview',
                      'webauthn-popup-preload.js',
                    ),
                    contextIsolation: true,
                    sandbox: true,
                  }
                : { session: contents.session },
            },
          };
        }
        // Everything else (target=_blank links, window.open() without
        // features) → open in the user's default browser.
        openExternalUrl(url);
        return { action: 'deny' };
      });

      contents.on('did-create-window', child => {
        child.webContents.setWebRTCIPHandlingPolicy(webRTCIPHandlingPolicy);
      });
      // Handle will download event from main process (prevent download dialog)
      contents.session.on('will-download', (_e, item) => {
        const downloadFolderPath = retrieveSettingValue(
          'downloadFolderPath',
          DEFAULT_APP_SETTINGS.downloadFolderPath,
        ) as string;

        if (downloadFolderPath !== '') {
          item.setSavePath(join(downloadFolderPath, item.getFilename()));
        }
      });
    }
  });

  mainWindow.webContents.on('did-finish-load', () => {
    const fns = onDidLoadFns;
    onDidLoadFns = null;

    if (!fns) return;

    for (const fn of fns) {
      fn(mainWindow);
    }
  });

  // Initialize System Tray
  const trayIcon: TrayIcon = new TrayIcon();

  // Initialize DBus interface
  const dbus = new DBus(trayIcon);

  // Initialize ipcApi
  ipcApi({
    mainWindow,
    settings: {
      app: settings,
      proxy: proxySettings,
      shortcuts: shortcutSettings,
    },
    trayIcon,
  });

  // Connect to the DBus after ipcApi took care of the System Tray
  dbus.start();

  // Manage Window State
  windowState.manage(mainWindow);

  // The library writes the state when the window closes. A process that is
  // killed never gets there, so the state is also written shortly after every
  // change.
  for (const windowEvent of [
    'resize',
    'move',
    'maximize',
    'unmaximize',
    'enter-full-screen',
    'leave-full-screen',
  ]) {
    (mainWindow as EventEmitter).on(windowEvent, saveWindowStateSoon);
  }

  // The library writes its state when the window has closed (its listener was
  // added above, so it runs first). A window closed while minimized is saved
  // as not maximized: the flag kept at `minimize` is written over that.
  let closedMinimized = false;
  mainWindow.on('close', () => {
    closedMinimized = Boolean(mainWindow?.isMinimized());
  });
  mainWindow.on('closed', () => {
    saveWindowStateSoon.cancel();
    try {
      const stateFile = userDataPath('window-state.json');
      const state = maximizedStateAfterMinimize(
        readJsonSync(stateFile),
        closedMinimized,
        // @ts-expect-error Property 'wasMaximized' does not exist on type 'App'.
        Boolean(app.wasMaximized),
      );
      if (state) {
        writeJsonSync(stateFile, state);
      }
    } catch (error) {
      debug('Window state not corrected', error);
    }
  });

  // The operating system ends the session (log off, shut down, restart, an
  // installer through the Restart Manager). The question may still be
  // cancelled, so it only saves; the end itself is a shutdown.
  mainWindow.on('query-session-end', () => {
    saveWindowStateSoon.cancel();
    saveWindowState();
  });
  mainWindow.on('session-end', () => requestShutdown('session-end'));

  // A close message sent to the window from outside (`taskkill` without /F,
  // "End task") is a request to end the app, not the user closing the window:
  // see createCloseOrigin.
  const closeOrigin = createCloseOrigin();
  if (isWindows) {
    mainWindow.hookWindowMessage(WM_SYSCOMMAND, wParam =>
      closeOrigin.systemCommand(wParam.readUInt32LE(0)),
    );
    mainWindow.hookWindowMessage(WM_CLOSE, () => closeOrigin.closeMessage());
  }

  // and load the index.html of the app.
  mainWindow.loadURL(`file://${__dirname}/index.html`);

  // Open the DevTools.
  if (isDevMode || process.argv.includes('--devtools')) {
    mainWindow.webContents.openDevTools();
  }

  // Windows deep linking handling on app launch
  if (isWindows) {
    onDidLoad((window: BrowserWindow) => {
      const deepLink = getDeepLinkFromArgs(process.argv);

      if (deepLink) {
        handleDeepLink(window, deepLink);
      }
    });
  }

  // Emitted when the window is closed.
  mainWindow.on('close', e => {
    debug('Window: close window');
    if (closeOrigin.consumeExternal() && !willQuitApp) {
      // Not the user: end the app instead of keeping it in the background.
      // The window stays until the shutdown is through.
      debug('Window: close requested from outside the app');
      e.preventDefault();
      requestShutdown('window-close');
      return;
    }

    // Dereference the window object, usually you would store windows
    // in an array if your app supports multi windows, this is the time
    // when you should delete the corresponding element.
    if (
      !willQuitApp &&
      retrieveSettingValue(
        'runInBackground',
        DEFAULT_APP_SETTINGS.runInBackground,
      )
    ) {
      e.preventDefault();
      if (isWindows) {
        debug('Window: minimize');
        mainWindow?.minimize();

        if (
          retrieveSettingValue(
            'closeToSystemTray',
            DEFAULT_APP_SETTINGS.closeToSystemTray,
          )
        ) {
          debug('Skip taskbar: true');
          mainWindow?.setSkipTaskbar(true);
        }
      } else if (isMac && mainWindow?.isFullScreen()) {
        debug('Window: leaveFullScreen and hide');
        mainWindow.once('leave-full-screen', () => {
          mainWindow?.hide();
        });
        mainWindow.setFullScreen(false);
      } else {
        debug('Window: hide');
        mainWindow?.hide();
      }
    } else if (!overrideAppQuitForUpdate) {
      debug('Quitting the app');
      dbus.stop();
      app.quit();
    }
  });

  // For Windows we need to store a flag to properly restore the window
  // if the window was maximized before minimizing it so system tray
  mainWindow.on('minimize', () => {
    // @ts-expect-error Property 'wasMaximized' does not exist on type 'App'.
    app.wasMaximized = app.isMaximized;

    if (
      retrieveSettingValue(
        'minimizeToSystemTray',
        DEFAULT_APP_SETTINGS.minimizeToSystemTray,
      )
    ) {
      debug('Skip taskbar: true');
      mainWindow?.setSkipTaskbar(true);
      trayIcon.show();
    }
  });

  mainWindow.on('maximize', () => {
    debug('Window: maximize');
    // @ts-expect-error Property 'isMaximized' does not exist on type 'App'.
    app.isMaximized = true;
    mainWindow?.setSkipTaskbar(false);
  });

  mainWindow.on('unmaximize', () => {
    debug('Window: unmaximize');
    // @ts-expect-error Property 'isMaximized' does not exist on type 'App'.
    app.isMaximized = false;
  });

  mainWindow.on('restore', () => {
    debug('Window: restore');
    mainWindow?.setSkipTaskbar(false);

    // @ts-expect-error Property 'wasMaximized' does not exist on type 'App'.
    if (app.wasMaximized) {
      debug('Window: was maximized before, maximize window');
      mainWindow?.maximize();
    }

    if (
      !retrieveSettingValue(
        'enableSystemTray',
        DEFAULT_APP_SETTINGS.enableSystemTray,
      )
    ) {
      debug('Tray: hiding tray icon');
      trayIcon.hide();
    }
  });

  if (isMac) {
    // Note: Do not remove the extension. See https://github.com/ferdium/ferdium-app/issues/1755 for explanation
    import('./electron/macOSPermissions.js').then(macOSPermissions => {
      const { askFormacOSPermissions } = macOSPermissions;

      setTimeout(() => askFormacOSPermissions(mainWindow!), ms('30s'));
    });
  }

  mainWindow.on('show', () => {
    debug('Skip taskbar: true');
    mainWindow?.setSkipTaskbar(false);
  });

  // @ts-expect-error Property 'isMaximized' does not exist on type 'App'.
  app.isMaximized = mainWindow.isMaximized();

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    openExternalUrl(url);
    return { action: 'deny' };
  });

  if (
    retrieveSettingValue('startMinimized', DEFAULT_APP_SETTINGS.startMinimized)
  ) {
    mainWindow.hide();
  } else {
    mainWindow.show();
  }

  app.whenReady().then(() => {
    if (
      retrieveSettingValue(
        'enableGlobalHideShortcut',
        DEFAULT_APP_SETTINGS.enableGlobalHideShortcut,
      )
    ) {
      // Toggle the window on 'Alt+X'
      globalShortcut.register(`${altKey()}+X`, () => {
        trayIcon._toggleWindow();
      });
    }
  });
};

// Allow passing command line parameters/switches to electron
// https://electronjs.org/docs/api/chrome-command-line-switches
// used for Kerberos support
// Usage e.g. MACOS
// $ Ferdium.app/Contents/MacOS/Ferdium --auth-server-whitelist *.mydomain.com --auth-negotiate-delegate-whitelist *.mydomain.com
const argv = minimist(process.argv.slice(1));

if (argv['auth-server-whitelist']) {
  app.commandLine.appendSwitch(
    'auth-server-whitelist',
    argv['auth-server-whitelist'],
  );
}
if (argv['auth-negotiate-delegate-whitelist']) {
  app.commandLine.appendSwitch(
    'auth-negotiate-delegate-whitelist',
    argv['auth-negotiate-delegate-whitelist'],
  );
}

// Apply workaround for https://github.com/electron/electron/pull/26432
app.commandLine.appendSwitch('disable-features', 'CrossOriginOpenerPolicy');

// This method will be called when Electron has finished
// initialization and is ready to create browser windows.
// Some APIs can only be used after this event occurs.
app.on('ready', () => {
  // force app to live in /Applications
  enforceMacOSAppLocation();

  // Register App URL
  if (!app.isDefaultProtocolClient(protocolClient, process.execPath)) {
    app.setAsDefaultProtocolClient(protocolClient, process.execPath);
  }

  if (isWindows) {
    const extraArgs = isDevMode ? `${__dirname} ` : '';
    const iconPath = asarPath(
      join(
        isDevMode ? `${__dirname}../src/` : __dirname,
        'assets/images/taskbar/win32/display.ico',
      ),
    );
    app.setUserTasks([
      {
        program: process.execPath,
        arguments: `${extraArgs}--reset-window`,
        iconPath,
        iconIndex: 0,
        title: 'Move Ferdium to Current Display',
        description: 'Restore the position and size of Ferdium',
      },
      {
        program: process.execPath,
        arguments: `${extraArgs}--quit`,
        iconPath,
        iconIndex: 0,
        title: 'Quit Ferdium',
        description: '',
      },
    ]);
  }

  initialize();

  // Initialize WebAuthn/passkey support on Linux
  if (isLinux) {
    setupWebAuthn({
      storagePath: userDataPath(),
      enableHardwareKeys: true,
    }).catch(error => {
      debug('WebAuthn setup failed:', error.message);
    });
  }

  createWindow();
});

// This is the worst possible implementation as the webview.webContents based callback doesn't work 🖕
// TODO: rewrite to handle multiple login calls
const noop = () => null;
let authCallback = noop;

app.on('login', (event, _webContents, _request, authInfo, callback) => {
  // @ts-expect-error Type '(username?: string | undefined, password?: string | undefined) => void' is not assignable to type '() => null'.
  authCallback = callback;
  debug('browser login event', authInfo);
  event.preventDefault();

  if (!authInfo.isProxy && authInfo.scheme === 'basic') {
    debug('basic auth handler', authInfo);
    basicAuthHandler(mainWindow!, authInfo);
  }
});

ipcMain.handle(
  'translate',
  async (_e, { text, translateToLanguage, translatorEngine }) => {
    const response = await translateTo(
      text,
      translateToLanguage,
      translatorEngine,
    );
    return response;
  },
);

// Handle translation requests from webview
ipcMain.handle(
  'get-translation',
  async (_e, key: string, params?: { [key: string]: string }) => {
    try {
      const locale = settings.get('locale') || 'en-US';
      const translations = generatedTranslations();
      let text: string = translations[locale]?.[key] || key;

      if (params) {
        Object.entries(params).forEach(([param, value]) => {
          text = text.replaceAll(`{${param}}`, value);
        });
      }

      return text;
    } catch {
      return key;
    }
  },
);

// Send translation cache to webview when requested
ipcMain.on('request-translation-cache', event => {
  try {
    const locale = settings.get('locale') || 'en-US';
    const translations = generatedTranslations();
    const contextMenuTranslations = {};

    // Extract only context menu related translations
    Object.keys(translations[locale] || {}).forEach(key => {
      if (key.startsWith('contextMenu.')) {
        contextMenuTranslations[key] = translations[locale][key];
      }
    });

    event.reply('translation-cache', contextMenuTranslations);
  } catch (error) {
    debug('Error sending translation cache:', error);
    event.reply('translation-cache', {});
  }
});

// TODO: evaluate if we need to store the authCallback for every service
ipcMain.on('feature-basic-auth-credentials', (_e, { user, password }) => {
  debug('Received basic auth credentials', user, '********');

  // @ts-expect-error Expected 0 arguments, but got 2.
  authCallback(user, password);
  authCallback = noop;
});

ipcMain.on('open-browser-window', (_e, { url, serviceId }) => {
  const serviceSession = session.fromPartition(`persist:service-${serviceId}`);
  installPermissionHandlers(serviceSession, () => mainWindow);
  const child = new BrowserWindow({
    parent: mainWindow,
    fullscreenable: false,
    webPreferences: {
      session: serviceSession,
    },
  });
  child.webContents.setWebRTCIPHandlingPolicy(webRTCIPHandlingPolicy);
  child.show();
  child.loadURL(url);
  debug('Received open-browser-window', url);
});

ipcMain.on(
  'modifyRequestHeaders',
  (_e, { modifiedRequestHeaders, serviceId }) => {
    debug(
      `Received modifyRequestHeaders ${modifiedRequestHeaders} for serviceId ${serviceId}`,
    );
    for (const headerFilterSet of modifiedRequestHeaders) {
      const { headers, requestFilters } = headerFilterSet;
      session
        .fromPartition(`persist:service-${serviceId}`)
        .webRequest.onBeforeSendHeaders(requestFilters, (details, callback) => {
          for (const key in headers) {
            if (Object.prototype.hasOwnProperty.call(headers, key)) {
              const value = headers[key];
              // eslint-disable-next-line no-param-reassign
              details.requestHeaders[key] = value;
            }
          }
          callback({ requestHeaders: details.requestHeaders });
        });
    }
  },
);

ipcMain.on('knownCertificateHosts', (_e, { knownHosts, serviceId }) => {
  debug(
    `Received knownCertificateHosts ${knownHosts} for serviceId ${serviceId}`,
  );
  session
    .fromPartition(`persist:service-${serviceId}`)
    .setCertificateVerifyProc((request, callback) => {
      // To know more about these callbacks: https://www.electronjs.org/docs/api/session#sessetcertificateverifyprocproc
      const { hostname } = request;
      if (
        knownHosts.find((item: string | string[]) => item.includes(hostname))
          .length > 0
      ) {
        callback(0);
      } else {
        callback(-2);
      }
    });
});

ipcMain.on('feature-basic-auth-cancel', () => {
  debug('Cancel basic auth');

  // @ts-expect-error Expected 0 arguments, but got 2.
  authCallback(null);
  authCallback = noop;
});

ipcMain.on('load-available-displays', (_e, data) => {
  debug('MAIN PROCESS: Received load-desktop-capturer-sources');
  mainWindow?.webContents.send(`select-capture-device:${data.serviceId}`, data);
});

// Handle synchronous messages from service webviews.

ipcMain.on('find-in-page', (e, text, options) => {
  const { sender: webContents } = e;
  if (webContents !== mainWindow?.webContents && typeof text === 'string') {
    const sanitizedOptions = {};
    for (const option of ['forward', 'findNext', 'matchCase']) {
      if (option in options) {
        sanitizedOptions[option] = !!options[option];
      }
    }
    const requestId = webContents.findInPage(text, sanitizedOptions);
    debug('Find in page', text, options, requestId);
    e.returnValue = requestId;
  } else {
    e.returnValue = null;
  }
});

ipcMain.on('stop-find-in-page', (e, action) => {
  const { sender: webContents } = e;
  if (webContents !== mainWindow?.webContents) {
    const validActions = [
      'clearSelection',
      'keepSelection',
      'activateSelection',
    ];
    if (validActions.includes(action)) {
      webContents.stopFindInPage(action);
    }
  }
  e.returnValue = null;
});

// A session's spellchecker loads its Hunspell dictionaries (downloaded from
// Google's CDN on Windows and Linux) whatever a page's `spellcheck` preference
// says, so it follows the app setting. The setting needs a restart anyway.
const isSpellcheckingEnabled = Boolean(
  retrieveSettingValue(
    'enableSpellchecking',
    DEFAULT_APP_SETTINGS.enableSpellchecking,
  ),
);
app.on('session-created', createdSession => {
  knownSessions.add(createdSession);
  createdSession.setSpellCheckerEnabled(isSpellcheckingEnabled);
});

ipcMain.on('set-spellchecker-locales', (_e, { locale, serviceId }) => {
  if (serviceId === undefined || !isSpellcheckingEnabled) {
    return;
  }

  const serviceSession = session.fromPartition(`persist:service-${serviceId}`);
  const [defaultLocale] = serviceSession.getSpellCheckerLanguages();
  debug(`Spellchecker default locale is: ${defaultLocale}`);

  const locales = [locale, defaultLocale, DEFAULT_APP_SETTINGS.fallbackLocale];
  debug(`Setting spellchecker locales to: ${locales}`);
  serviceSession.setSpellCheckerLanguages(locales);
});

ipcMain.handle('get-desktop-capturer-sources', () =>
  desktopCapturer.getSources({
    types: ['screen', 'window'],
  }),
);

ipcMain.on('window.toolbar-double-clicked', () => {
  if (mainWindow?.isMaximized()) {
    mainWindow.unmaximize();
  } else {
    mainWindow?.maximize();
  }
});

ipcMain.on('stop-download', (_e, data) => {
  debug(`stopping download from main process ${data}`);
  mainWindow?.webContents.send('stop-download', data);
});

ipcMain.on('toggle-pause-download', (_e, data) => {
  debug(`stopping download from main process ${data}`);
  mainWindow?.webContents.send('toggle-pause-download', data);
});

// Quit when all windows are closed.
app.on('window-all-closed', () => {
  // On macos it is common for applications and their menu bar to stay active until the user quits explicitly with Cmd + Q
  if (
    retrieveSettingValue(
      'runInBackground',
      DEFAULT_APP_SETTINGS.runInBackground,
    )
  ) {
    debug('Window: all windows closed, quit app');
    if (!overrideAppQuitForUpdate) {
      // TODO: based on https://github.com/electron-userland/electron-builder/issues/6058#issuecomment-1130344017 (not yet tested since we don't have signed builds yet for macos)
      app.quit();
    }
  } else {
    debug("Window: don't quit app");
  }
});

appEvents.on('install-update', () => {
  willQuitApp = true;
  overrideAppQuitForUpdate = true;
});

app.on('before-quit', event => {
  // The shutdown is through (or an update installs, which quits by itself)
  if (shutdown.state === 'done' || overrideAppQuitForUpdate) {
    willQuitApp = true;
    saveWindowStateSoon.flush();
    return;
  }

  // The shutdown is under way and quits when it is through
  if (shutdown.state === 'flushing') {
    event.preventDefault();
    return;
  }

  // The user quits (menu, tray, keyboard): the only case with a question,
  // and only while there is a window to ask in
  const yesButtonIndex = 0;
  let selection = yesButtonIndex;
  if (
    mainWindow &&
    !mainWindow.isDestroyed() &&
    retrieveSettingValue('confirmOnQuit', DEFAULT_APP_SETTINGS.confirmOnQuit)
  ) {
    selection = dialog.showMessageBoxSync(mainWindow, {
      type: 'question',
      message: 'Quit',
      detail: 'Do you really want to quit Ferdium?',
      buttons: ['Yes', 'No'],
    });
  }
  event.preventDefault();
  if (selection === yesButtonIndex) {
    willQuitApp = true;
    shutdown.run('quit');
  }
});

app.on('will-quit', () => {
  // Nothing is written after this point
  saveWindowStateSoon.cancel();
});

app.on('activate', () => {
  // On macos it's common to re-create a window in the app when the dock icon is clicked and there are no other windows open.
  if (mainWindow === null) {
    createWindow();
  } else {
    mainWindow?.show();
  }
});

// Default handler for windows that are not service webviews, e.g. popups
// opened by a service (the main window and the webviews install their own
// handlers in createWindow). Links that would open a new tab go to the default
// browser; nested window.open() popups are allowed.
app.on('web-contents-created', (_createdEvent, contents) => {
  contents.setWindowOpenHandler(({ url, disposition, features }) => {
    if (disposition === 'foreground-tab') {
      openExternalUrl(url);
      return { action: 'deny' };
    }

    return {
      action: 'allow',
      overrideBrowserWindowOptions: popupWindowOptions(
        features,
        isPositionValid,
      ),
    };
  });
});

app.on('will-finish-launching', () => {
  // Protocol handler for macOS
  app.on('open-url', (event, url) => {
    event.preventDefault();

    onDidLoad((window: BrowserWindow) => {
      debug('open-url event', url);
      handleDeepLink(window, url);
    });
  });
});

app.on(
  'certificate-error',
  (event, _webContents, _url, _error, certificate, callback) => {
    // On certificate error we disable default behaviour (stop loading the page)
    // and we then say "it is all fine - true" to the callback
    event.preventDefault();

    const useSelfSignedCertificates =
      retrieveSettingValue(
        'useSelfSignedCertificates',
        DEFAULT_APP_SETTINGS.useSelfSignedCertificates,
      ) === true;

    // Check if the certificate is trusted
    if (!useSelfSignedCertificates) {
      callback(false);
      return;
    }

    callback(checkIfCertIsPresent(certificate));
  },
);

ipcMain.on('relaunch-app', async (_, options) => {
  // Ask user to confirm
  const result = await dialog.showMessageBox(mainWindow!, options);

  if (result.response === options.cancelId) {
    return;
  }

  app.relaunch();
  app.quit();
});
