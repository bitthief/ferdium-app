import { posix, win32 } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Checks applied in the main process to <webview> tags and to navigation
 * (no Electron imports, so the rules can be unit tested).
 */

export type WebviewKind = 'service' | 'todos' | 'none';

const pathApiFor = (platform: string) => (platform === 'win32' ? win32 : posix);

/**
 * Turns a path or file: URL (a preload value, an app file) into a comparable
 * absolute path, lower-cased on Windows. Returns null when it is neither.
 */
export const normalizeFilePath = (
  value: unknown,
  platform: string = process.platform,
): string | null => {
  if (typeof value !== 'string' || value === '') {
    return null;
  }
  const isWindows = platform === 'win32';
  const pathApi = pathApiFor(platform);

  let candidate = value;
  if (/^file:/i.test(candidate)) {
    try {
      candidate = fileURLToPath(candidate, { windows: isWindows });
    } catch {
      return null;
    }
  }
  if (!pathApi.isAbsolute(candidate)) {
    return null;
  }

  const normalized = pathApi.normalize(candidate);
  return isWindows ? normalized.toLowerCase() : normalized;
};

/** The preload scripts the app itself ships, relative to the app directory. */
export const appPreloads = (
  appDirectory: string,
  platform: string = process.platform,
): Record<Exclude<WebviewKind, 'none'>, string> => {
  const pathApi = pathApiFor(platform);
  return {
    service: pathApi.join(appDirectory, 'webview', 'recipe.js'),
    todos: pathApi.join(appDirectory, 'features', 'todos', 'preload.js'),
  };
};

/**
 * Which of the app's webviews a set of preload values belongs to, or null
 * when a preload is not one of the app's own scripts.
 */
export const classifyPreload = (
  preloads: unknown[],
  appDirectory: string,
  platform: string = process.platform,
): WebviewKind | null => {
  const given = preloads.filter(
    value => value !== undefined && value !== null && value !== '',
  );
  if (given.length === 0) {
    return 'none';
  }

  const known = appPreloads(appDirectory, platform);
  const kinds = new Set<WebviewKind | null>(
    given.map(value => {
      const normalized = normalizeFilePath(value, platform);
      if (!normalized) {
        return null;
      }
      if (normalized === normalizeFilePath(known.service, platform)) {
        return 'service';
      }
      if (normalized === normalizeFilePath(known.todos, platform)) {
        return 'todos';
      }
      return null;
    }),
  );

  if (kinds.size !== 1 || kinds.has(null)) {
    return null;
  }
  return [...kinds][0];
};

const hasProtocol = (url: unknown, protocols: string[]): boolean => {
  if (typeof url !== 'string') {
    return false;
  }
  try {
    return protocols.includes(new URL(url).protocol);
  } catch {
    return false;
  }
};

/** A service or todos webview may only start on a web page (or blank). */
export const isAllowedWebviewSrc = (src: unknown): boolean =>
  src === undefined ||
  src === null ||
  src === '' ||
  hasProtocol(src, ['http:', 'https:', 'about:']);

/**
 * Popups that open inside the app (on the service's session). An empty URL
 * is `window.open('', name, features)`, which Slack uses for huddles.
 */
export const isAllowedPopupUrl = (url: unknown): boolean =>
  url === '' || hasProtocol(url, ['http:', 'https:', 'about:', 'blob:']);

// Schemes a service page must never navigate to. Chromium already blocks
// most of these from web content, but not when a recipe disabled web
// security.
const BLOCKED_NAVIGATION_PROTOCOLS = new Set([
  'file:',
  'chrome:',
  'chrome-devtools:',
  'devtools:',
  'chrome-extension:',
  'view-source:',
]);

export const isBlockedServiceNavigation = (url: unknown): boolean => {
  if (typeof url !== 'string') {
    return true;
  }
  try {
    return BLOCKED_NAVIGATION_PROTOCOLS.has(new URL(url).protocol);
  } catch {
    return true;
  }
};

/**
 * The main window (Node enabled) may only show the app's own files:
 * file: URLs below the app directory.
 */
export const isAllowedMainWindowNavigation = (
  url: unknown,
  appDirectory: string,
  platform: string = process.platform,
): boolean => {
  if (typeof url !== 'string' || !/^file:/i.test(url)) {
    return false;
  }
  let target: string | null;
  try {
    const { origin, pathname } = new URL(url);
    target = normalizeFilePath(`file://${pathname}`, platform);
    if (origin !== 'null' && origin !== 'file://') {
      return false;
    }
  } catch {
    return false;
  }
  const root = normalizeFilePath(appDirectory, platform);
  if (!target || !root) {
    return false;
  }

  const pathApi = pathApiFor(platform);
  const relative = pathApi.relative(root, target);
  return (
    relative !== '' &&
    !relative.startsWith('..') &&
    !pathApi.isAbsolute(relative)
  );
};

export interface WebviewAttachOptions {
  appDirectory: string;
  allowDisableWebSecurity: boolean;
  platform?: string;
}

export interface WebviewAttachDecision {
  allow: boolean;
  kind?: WebviewKind;
  reason?: string;
}

/**
 * Applied in `will-attach-webview`: refuses webviews with a foreign preload
 * or a non-web src, and forces the web preferences that no recipe needs
 * relaxed. Mutates `webPreferences` in place, as Electron expects.
 */
export const hardenWebviewAttach = (
  webPreferences: Record<string, any>,
  params: Record<string, any>,
  options: WebviewAttachOptions,
): WebviewAttachDecision => {
  const platform = options.platform ?? process.platform;
  // What Electron will load: webPreferences.preload (a path), else the older
  // preloadURL; the attribute in params only when neither is set.
  const loaded = [webPreferences.preload, webPreferences.preloadURL].find(
    value => typeof value === 'string' && value !== '',
  );
  const kind = classifyPreload(
    [loaded ?? params.preload],
    options.appDirectory,
    platform,
  );

  if (kind === null) {
    return { allow: false, reason: 'preload is not one of the app scripts' };
  }
  if (!isAllowedWebviewSrc(params.src)) {
    return { allow: false, kind, reason: 'src is not a web page' };
  }

  const forced: Record<string, boolean> = {
    nodeIntegrationInSubFrames: false,
    contextIsolation: true,
    webviewTag: false,
  };
  // The recipe preload needs Node (structural: it loads the recipe modules);
  // no other webview gets it, and never the page's sub frames.
  if (kind !== 'service') {
    forced.nodeIntegration = false;
  }
  if (
    webPreferences.webSecurity === false &&
    !options.allowDisableWebSecurity
  ) {
    forced.webSecurity = true;
  }
  // Electron itself allows insecure content when web security is off (a
  // recipe the user opted in); otherwise keep it off.
  if (webPreferences.webSecurity !== false || forced.webSecurity) {
    forced.allowRunningInsecureContent = false;
  }
  Object.assign(webPreferences, forced);

  return { allow: true, kind };
};
