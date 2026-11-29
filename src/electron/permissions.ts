/**
 * Permission policy for service sessions (no Electron imports, so it can be
 * unit tested; the wiring lives in permissionHandlers.ts).
 *
 * - ALWAYS_ALLOWED: needed for messaging services to work and low risk.
 * - ASK_USER: granted only after the user agreed in a prompt; the answer is
 *   remembered per origin (and per media type) until the app restarts.
 * - everything else is denied.
 */

export const ALWAYS_ALLOWED = new Set<string>([
  'notifications',
  'fullscreen',
  'pointerLock',
  'clipboard-sanitized-write',
  'speaker-selection',
]);

export const ASK_USER = new Set<string>([
  'media',
  'display-capture',
  'clipboard-read',
  'idle-detection',
]);

// Checks Chromium follows with a request (which prompts): reported available
// unless the user said no. Others (idle detection reads only the status
// before starting) are reported available only after an explicit grant.
const LENIENT_CHECKS = new Set<string>(['media', 'clipboard-read']);

// Answered as available for feature detection only: device access itself is
// gated by the session's select-hid-device / select-usb-device /
// select-serial-port events.
const CHECK_ONLY_ALLOWED = new Set<string>(['hid', 'serial', 'usb']);

export interface PermissionPromptRequest {
  origin: string;
  permission: string;
  capabilities: string[];
}

export type PermissionPrompt = (
  request: PermissionPromptRequest,
) => Promise<boolean>;

export const originOf = (url: string | undefined | null): string | null => {
  if (!url) {
    return null;
  }
  try {
    const { origin } = new URL(url);
    return origin && origin !== 'null' ? origin : null;
  } catch {
    return null;
  }
};

/**
 * What a request covers. Ferdium's screen sharing (src/webview/screenshare.ts)
 * goes through getUserMedia with a desktop source, which arrives as a `media`
 * request without audio or video types: that is treated as screen capture.
 */
export const permissionCapabilities = (
  permission: string,
  mediaTypes?: readonly string[],
): string[] => {
  if (permission !== 'media') {
    return [permission];
  }
  const types = (mediaTypes ?? []).filter(
    type => type === 'audio' || type === 'video',
  );
  return types.length > 0
    ? [...new Set(types)]
        .sort((a, b) => a.localeCompare(b))
        .map(type => `media:${type}`)
    : ['media:screen'];
};

const PHRASES: Record<string, string> = {
  'media:audio': 'use your microphone',
  'media:video': 'use your camera',
  'media:screen': 'share your screen',
  'display-capture': 'capture your screen',
  'clipboard-read': 'read your clipboard',
  'idle-detection': 'detect when you are idle',
};

const joinWithAnd = (items: string[]): string =>
  items.length <= 1
    ? items.join('')
    : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;

export const describePermissionRequest = (
  origin: string,
  capabilities: string[],
): { message: string; detail: string } => ({
  message: `${origin} wants to ${joinWithAnd(
    capabilities.map(capability => PHRASES[capability] ?? capability),
  )}.`,
  detail:
    'Ferdium remembers your answer for this site until you restart the app.',
});

export class SessionPermissionPolicy {
  private readonly decisions = new Map<string, boolean>();

  private readonly pending = new Map<string, Promise<boolean>>();

  constructor(private readonly prompt: PermissionPrompt) {}

  private key(origin: string, capability: string): string {
    return `${origin}\n${capability}`;
  }

  /** Answer for the session's permission request handler. */
  async request(
    permission: string,
    requestingUrl: string | undefined | null,
    mediaTypes?: readonly string[],
  ): Promise<boolean> {
    if (ALWAYS_ALLOWED.has(permission)) {
      return true;
    }
    if (!ASK_USER.has(permission)) {
      return false;
    }

    const origin = originOf(requestingUrl);
    if (!origin) {
      return false;
    }

    const capabilities = permissionCapabilities(permission, mediaTypes);
    const known = capabilities.map(capability =>
      this.decisions.get(this.key(origin, capability)),
    );
    if (known.includes(false)) {
      return false;
    }
    const undecided = capabilities.filter((_, index) => known[index] !== true);
    if (undecided.length === 0) {
      return true;
    }

    // Several requests for the same thing while a prompt is open share it.
    const pendingKey = this.key(origin, undecided.join(','));
    let answer = this.pending.get(pendingKey);
    if (!answer) {
      answer = this.prompt({ origin, permission, capabilities: undecided })
        .then(granted => granted === true)
        .catch(() => false)
        .then(granted => {
          for (const capability of undecided) {
            this.decisions.set(this.key(origin, capability), granted);
          }
          this.pending.delete(pendingKey);
          return granted;
        });
      this.pending.set(pendingKey, answer);
    }
    return answer;
  }

  /**
   * Answer for the session's permission check handler. Chromium reports
   * `false` to pages as "denied", after which many call UIs never ask at
   * all, so camera, microphone and clipboard reads report available unless
   * the user said no in this session: the request handler above remains the
   * gate for those. Other promptable permissions report available only once
   * the user allowed them in this session.
   */
  check(
    permission: string,
    requestingOrigin: string | undefined | null,
    mediaType?: string,
  ): boolean {
    if (ALWAYS_ALLOWED.has(permission) || CHECK_ONLY_ALLOWED.has(permission)) {
      return true;
    }
    if (!ASK_USER.has(permission)) {
      return false;
    }

    const lenient = LENIENT_CHECKS.has(permission);
    const origin = originOf(requestingOrigin);
    if (!origin) {
      return lenient;
    }

    const capabilities =
      permission === 'media'
        ? mediaType === 'audio' || mediaType === 'video'
          ? [`media:${mediaType}`]
          : ['media:audio', 'media:video']
        : [permission];

    const decided = capabilities.map(capability =>
      this.decisions.get(this.key(origin, capability)),
    );
    if (lenient) {
      return !decided.includes(false);
    }
    return decided.every(decision => decision === true);
  }
}
