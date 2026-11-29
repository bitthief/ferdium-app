/* eslint-disable global-require */
// Loaded at the end of index.html's body as a file (not inline) so the
// window's Content-Security-Policy can forbid inline scripts.
(() => {
  document
    .querySelector('body')
    ?.classList.add(process.env.OS_PLATFORM || process.platform);
  const { isDevMode } = require('./environment-remote');
  if (!isDevMode) {
    return;
  }

  // Here we must access `debug` directly (instead of through `preload-safe-debug`),
  // because we need to set the log level.
  // However, this is safe, because we aren't in a preload script.
  const debugging = require('debug');
  debugging.enable(process.env.DEBUG);

  const debug = debugging('Index');

  document.querySelector('body')?.classList.add('isDevMode');

  const lrHost = 'http://localhost:35729';
  const s = document.createElement('script');
  s.async = true;
  s.setAttribute('src', `${lrHost}/livereload.js`);
  document.body.append(s);

  s.addEventListener('load', () => {
    debug('livereload loaded');
    const liveReloadWindow = window as any;
    const originalReloadBehaviour = liveReloadWindow._onLiveReloadFileChanged;

    liveReloadWindow._onLiveReloadFileChanged = file => {
      const isTodoPreloadPath = file.path.includes(
        '/build/features/todos/preload.js',
      );
      if (
        !file.path.includes('/build/webview/') &&
        !file.path.includes('/build/index.js') &&
        !file.path.includes('/build/electron/') &&
        !isTodoPreloadPath
      ) {
        originalReloadBehaviour(file);
      } else if (isTodoPreloadPath) {
        debug('Livereload: Reloading all webviews');
        const webview = document.querySelector(
          'webview[partition="persist:todos"]',
        ) as any;
        if (webview) webview.reload();
      } else if (file.path.includes('/build/webview/')) {
        debug('Livereload: Reloading all webviews');
        for (const webview of document.querySelectorAll('webview')) {
          (webview as any).reload();
        }
      } else {
        debug(
          'Livereload: skip reload as only main process files have changed',
        );
      }
    };
  });
})();
