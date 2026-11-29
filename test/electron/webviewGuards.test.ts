import {
  classifyPreload,
  hardenWebviewAttach,
  isAllowedMainWindowNavigation,
  isAllowedPopupUrl,
  isAllowedWebviewSrc,
  isBlockedServiceNavigation,
  normalizeFilePath,
} from '../../src/electron/webviewGuards';

const WIN_APP = 'C:\\Program Files\\Ferdium\\resources\\app.asar';
const WIN_RECIPE = `${WIN_APP}\\webview\\recipe.js`;
const WIN_RECIPE_URL =
  'file:///C:/Program%20Files/Ferdium/resources/app.asar/webview/recipe.js';
const WIN_TODOS_URL =
  'file:///c:/program%20files/ferdium/resources/app.asar/features/todos/preload.js';

const MAC_APP = '/Applications/Ferdium.app/Contents/Resources/app.asar';
const MAC_RECIPE = `${MAC_APP}/webview/recipe.js`;
const MAC_RECIPE_URL =
  'file:///Applications/Ferdium.app/Contents/Resources/app.asar/webview/recipe.js';

describe('webviewGuards', () => {
  describe('normalizeFilePath', () => {
    it('accepts absolute paths and file URLs', () => {
      expect(normalizeFilePath(WIN_RECIPE_URL, 'win32')).toBe(
        WIN_RECIPE.toLowerCase(),
      );
      expect(normalizeFilePath(MAC_RECIPE_URL, 'darwin')).toBe(MAC_RECIPE);
      expect(normalizeFilePath('/a/b/../c.js', 'linux')).toBe('/a/c.js');
    });

    it.each(['', 'recipe.js', './webview/recipe.js', 'https://x/y.js', 42])(
      'refuses %p',
      value => {
        expect(normalizeFilePath(value, 'linux')).toBeNull();
      },
    );
  });

  describe('classifyPreload', () => {
    it('recognises the recipe and todos preloads in every form', () => {
      expect(
        classifyPreload([WIN_RECIPE, WIN_RECIPE_URL], WIN_APP, 'win32'),
      ).toBe('service');
      expect(
        classifyPreload([WIN_RECIPE.toUpperCase()], WIN_APP, 'win32'),
      ).toBe('service');
      expect(classifyPreload([WIN_TODOS_URL], WIN_APP, 'win32')).toBe('todos');
      expect(
        classifyPreload([MAC_RECIPE, MAC_RECIPE_URL], MAC_APP, 'darwin'),
      ).toBe('service');
      expect(classifyPreload([undefined, '', null], MAC_APP, 'darwin')).toBe(
        'none',
      );
    });

    it('refuses a preload outside the app or a mix of preloads', () => {
      expect(classifyPreload(['/tmp/evil.js'], MAC_APP, 'darwin')).toBeNull();
      expect(
        classifyPreload(
          [`${MAC_APP}/webview/../../evil.js`],
          MAC_APP,
          'darwin',
        ),
      ).toBeNull();
      expect(
        classifyPreload(
          [MAC_RECIPE, `${MAC_APP}/features/todos/preload.js`],
          MAC_APP,
          'darwin',
        ),
      ).toBeNull();
      // Case matters outside Windows.
      expect(
        classifyPreload([MAC_RECIPE.toUpperCase()], MAC_APP, 'darwin'),
      ).toBeNull();
    });
  });

  describe('URL rules', () => {
    it('allows web pages as webview src', () => {
      expect(isAllowedWebviewSrc('https://web.whatsapp.com')).toBe(true);
      expect(isAllowedWebviewSrc('http://localhost:8080')).toBe(true);
      expect(isAllowedWebviewSrc('about:blank')).toBe(true);
      expect(isAllowedWebviewSrc('')).toBe(true);
      expect(isAllowedWebviewSrc('file:///etc/passwd')).toBe(false);
      expect(isAllowedWebviewSrc('ftp://example.com/')).toBe(false);
    });

    it('allows web and blank popups only', () => {
      expect(isAllowedPopupUrl('')).toBe(true);
      expect(isAllowedPopupUrl('about:blank')).toBe(true);
      expect(isAllowedPopupUrl('https://accounts.google.com/o/oauth2')).toBe(
        true,
      );
      expect(isAllowedPopupUrl('file:///C:/Windows/win.ini')).toBe(false);
      expect(isAllowedPopupUrl('mailto:a@b.c')).toBe(false);
    });

    it('blocks local and browser-internal navigations of service pages', () => {
      expect(isBlockedServiceNavigation('file:///etc/passwd')).toBe(true);
      expect(isBlockedServiceNavigation('chrome://gpu')).toBe(true);
      expect(isBlockedServiceNavigation('not a url')).toBe(true);
      expect(isBlockedServiceNavigation('https://app.slack.com/')).toBe(false);
      expect(isBlockedServiceNavigation('mailto:a@b.c')).toBe(false);
      expect(isBlockedServiceNavigation('blob:https://x/y')).toBe(false);
    });

    it('keeps the main window on the app files', () => {
      expect(
        isAllowedMainWindowNavigation(
          'file:///C:/Program%20Files/Ferdium/resources/app.asar/index.html#/settings',
          WIN_APP,
          'win32',
        ),
      ).toBe(true);
      expect(
        isAllowedMainWindowNavigation(
          `file://${MAC_APP}/index.html`,
          MAC_APP,
          'darwin',
        ),
      ).toBe(true);
      expect(
        isAllowedMainWindowNavigation(
          'file:///C:/Users/me/Downloads/dropped.html',
          WIN_APP,
          'win32',
        ),
      ).toBe(false);
      expect(
        isAllowedMainWindowNavigation(
          'https://example.com/',
          MAC_APP,
          'darwin',
        ),
      ).toBe(false);
    });
  });

  describe('hardenWebviewAttach', () => {
    const options = {
      appDirectory: MAC_APP,
      allowDisableWebSecurity: false,
      platform: 'darwin',
    };

    it('keeps the recipe preload and its Node, forces the rest', () => {
      const webPreferences: Record<string, any> = {
        preload: MAC_RECIPE,
        nodeIntegration: true,
        nodeIntegrationInSubFrames: true,
        contextIsolation: false,
        webSecurity: false,
        webviewTag: true,
      };
      const decision = hardenWebviewAttach(
        webPreferences,
        { src: 'https://web.whatsapp.com', preload: MAC_RECIPE_URL },
        options,
      );

      expect(decision).toEqual({ allow: true, kind: 'service' });
      expect(webPreferences).toEqual({
        preload: MAC_RECIPE,
        nodeIntegration: true,
        nodeIntegrationInSubFrames: false,
        contextIsolation: true,
        webSecurity: true,
        webviewTag: false,
        allowRunningInsecureContent: false,
      });
    });

    it('lets web security off only when the user allowed it', () => {
      const webPreferences: Record<string, any> = {
        preload: MAC_RECIPE,
        webSecurity: false,
      };
      hardenWebviewAttach(
        webPreferences,
        { src: 'https://x.example' },
        { ...options, allowDisableWebSecurity: true },
      );

      expect(webPreferences.webSecurity).toBe(false);
      expect(webPreferences.allowRunningInsecureContent).toBeUndefined();
    });

    it('removes Node from webviews without the recipe preload', () => {
      const todos: Record<string, any> = {
        preload: `${MAC_APP}/features/todos/preload.js`,
        nodeIntegration: true,
      };
      const bare: Record<string, any> = { nodeIntegration: true };

      expect(
        hardenWebviewAttach(todos, { src: 'https://app.todoist.com' }, options),
      ).toEqual({ allow: true, kind: 'todos' });
      expect(todos.nodeIntegration).toBe(false);
      expect(hardenWebviewAttach(bare, { src: '' }, options)).toEqual({
        allow: true,
        kind: 'none',
      });
      expect(bare.nodeIntegration).toBe(false);
    });

    it('classifies on the preload Electron loads, not the attribute', () => {
      const webPreferences: Record<string, any> = { preload: MAC_RECIPE };

      expect(
        hardenWebviewAttach(
          webPreferences,
          { src: 'https://x.example', preload: 'file:///somewhere/else.js' },
          options,
        ),
      ).toEqual({ allow: true, kind: 'service' });
      expect(
        hardenWebviewAttach(
          {},
          { src: 'https://x.example', preload: MAC_RECIPE_URL },
          options,
        ),
      ).toEqual({ allow: true, kind: 'service' });
    });

    it('refuses a foreign preload or a non-web src', () => {
      expect(
        hardenWebviewAttach(
          { preload: '/tmp/evil.js' },
          { src: 'https://x.example' },
          options,
        ).allow,
      ).toBe(false);
      expect(
        hardenWebviewAttach(
          { preload: MAC_RECIPE },
          { src: 'file:///etc/passwd' },
          options,
        ).allow,
      ).toBe(false);
    });
  });
});
