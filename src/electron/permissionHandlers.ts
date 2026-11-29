import {
  type BrowserWindow,
  type MessageBoxOptions,
  type Session,
  dialog,
} from 'electron';
import {
  type PermissionPromptRequest,
  SessionPermissionPolicy,
  describePermissionRequest,
} from './permissions';

const debug = require('../preload-safe-debug')('Ferdium:Permissions');

const sessionsWithHandlers = new WeakSet<Session>();

const askUser = async (
  { origin, capabilities }: PermissionPromptRequest,
  parent: BrowserWindow | undefined,
): Promise<boolean> => {
  const { message, detail } = describePermissionRequest(origin, capabilities);
  const options: MessageBoxOptions = {
    type: 'question',
    title: 'Permission request',
    message,
    detail,
    buttons: ['Deny', 'Allow'],
    defaultId: 0,
    cancelId: 0,
    noLink: true,
  };

  // A sheet on a hidden window would never be seen; use a free dialog then.
  const { response } =
    parent && !parent.isDestroyed() && parent.isVisible()
      ? await dialog.showMessageBox(parent, options)
      : await dialog.showMessageBox(options);

  return response === 1;
};

/**
 * Installs the permission request and check handlers on a service session
 * (once per session). See permissions.ts for the policy.
 */
export const installPermissionHandlers = (
  ses: Session,
  getParentWindow: () => BrowserWindow | undefined,
): void => {
  if (sessionsWithHandlers.has(ses)) {
    return;
  }
  sessionsWithHandlers.add(ses);

  const policy = new SessionPermissionPolicy(request =>
    askUser(request, getParentWindow()),
  );

  ses.setPermissionRequestHandler(
    (webContents, permission, callback, details) => {
      const requestingUrl =
        details?.requestingUrl ||
        ('securityOrigin' in details ? details.securityOrigin : undefined) ||
        webContents?.getURL();
      const mediaTypes =
        'mediaTypes' in details ? details.mediaTypes : undefined;

      policy.request(permission, requestingUrl, mediaTypes).then(
        granted => {
          if (!granted) {
            debug(
              `Denied permission request: ${permission} from ${requestingUrl}`,
            );
          }
          callback(granted);
        },
        () => callback(false),
      );
    },
  );

  ses.setPermissionCheckHandler(
    (webContents, permission, requestingOrigin, details) =>
      policy.check(
        permission,
        requestingOrigin ||
          details?.securityOrigin ||
          details?.requestingUrl ||
          webContents?.getURL(),
        details?.mediaType,
      ),
  );
};
