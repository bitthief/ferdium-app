import {
  SessionPermissionPolicy,
  describePermissionRequest,
  originOf,
  permissionCapabilities,
} from '../../src/electron/permissions';

const MEET = 'https://meet.example.com/abc-defg';
const OTHER = 'https://chat.example.org/room';

describe('permissions', () => {
  describe('originOf', () => {
    it('returns the origin of a URL', () => {
      expect(originOf(MEET)).toBe('https://meet.example.com');
    });

    it.each([undefined, null, '', 'not a url', 'data:text/plain,x'])(
      'returns null for %p',
      value => {
        expect(originOf(value)).toBeNull();
      },
    );
  });

  describe('permissionCapabilities', () => {
    it('splits media by type and treats a typeless request as screen capture', () => {
      expect(permissionCapabilities('media', ['video', 'audio'])).toEqual([
        'media:audio',
        'media:video',
      ]);
      expect(permissionCapabilities('media', [])).toEqual(['media:screen']);
      expect(permissionCapabilities('media')).toEqual(['media:screen']);
      expect(permissionCapabilities('clipboard-read')).toEqual([
        'clipboard-read',
      ]);
    });
  });

  describe('describePermissionRequest', () => {
    it('names the origin and what it asks for', () => {
      expect(
        describePermissionRequest('https://meet.example.com', [
          'media:audio',
          'media:video',
        ]).message,
      ).toBe(
        'https://meet.example.com wants to use your microphone and use your camera.',
      );
    });
  });

  describe('SessionPermissionPolicy.request', () => {
    it('allows notifications without asking', async () => {
      const prompt = jest.fn();
      const policy = new SessionPermissionPolicy(prompt);

      await expect(policy.request('notifications', MEET)).resolves.toBe(true);
      expect(prompt).not.toHaveBeenCalled();
    });

    it.each(['geolocation', 'midi', 'openExternal', 'unknown', 'hid'])(
      'denies %s without asking',
      async permission => {
        const prompt = jest.fn();
        const policy = new SessionPermissionPolicy(prompt);

        await expect(policy.request(permission, MEET)).resolves.toBe(false);
        expect(prompt).not.toHaveBeenCalled();
      },
    );

    it.each(['clipboard-read', 'display-capture', 'idle-detection'])(
      'asks before granting %s',
      async permission => {
        const prompt = jest.fn().mockResolvedValue(false);
        const policy = new SessionPermissionPolicy(prompt);

        await expect(policy.request(permission, MEET)).resolves.toBe(false);
        expect(prompt).toHaveBeenCalledTimes(1);
      },
    );

    it('asks once per origin for camera and microphone, then remembers', async () => {
      const prompt = jest.fn().mockResolvedValue(true);
      const policy = new SessionPermissionPolicy(prompt);

      await expect(
        policy.request('media', MEET, ['audio', 'video']),
      ).resolves.toBe(true);
      await expect(policy.request('media', MEET, ['audio'])).resolves.toBe(
        true,
      );
      await expect(
        policy.request('media', `${MEET}/other-call`, ['video']),
      ).resolves.toBe(true);
      expect(prompt).toHaveBeenCalledTimes(1);
      expect(prompt).toHaveBeenCalledWith({
        origin: 'https://meet.example.com',
        permission: 'media',
        capabilities: ['media:audio', 'media:video'],
      });

      // Another origin is asked separately.
      await policy.request('media', OTHER, ['audio']);
      expect(prompt).toHaveBeenCalledTimes(2);
    });

    it('remembers a denial and does not ask again', async () => {
      const prompt = jest.fn().mockResolvedValue(false);
      const policy = new SessionPermissionPolicy(prompt);

      await expect(policy.request('clipboard-read', MEET)).resolves.toBe(false);
      await expect(policy.request('clipboard-read', MEET)).resolves.toBe(false);
      expect(prompt).toHaveBeenCalledTimes(1);
    });

    it('asks only for the media types not decided yet', async () => {
      const prompt = jest.fn().mockResolvedValue(true);
      const policy = new SessionPermissionPolicy(prompt);

      await policy.request('media', MEET, ['audio']);
      await policy.request('media', MEET, ['audio', 'video']);

      expect(prompt).toHaveBeenLastCalledWith(
        expect.objectContaining({ capabilities: ['media:video'] }),
      );
    });

    it('shares one prompt between concurrent identical requests', async () => {
      const resolvers: ((granted: boolean) => void)[] = [];
      const prompt = jest.fn(
        () =>
          new Promise<boolean>(resolve => {
            resolvers.push(resolve);
          }),
      );
      const policy = new SessionPermissionPolicy(prompt);

      const first = policy.request('media', MEET, ['video']);
      const second = policy.request('media', MEET, ['video']);
      for (const resolve of resolvers) {
        resolve(true);
      }

      await expect(Promise.all([first, second])).resolves.toEqual([true, true]);
      expect(prompt).toHaveBeenCalledTimes(1);
    });

    it('denies when the prompt fails or the origin is unknown', async () => {
      const failing = new SessionPermissionPolicy(
        jest.fn().mockRejectedValue(new Error('no window')),
      );
      await expect(failing.request('clipboard-read', MEET)).resolves.toBe(
        false,
      );

      const prompt = jest.fn().mockResolvedValue(true);
      const policy = new SessionPermissionPolicy(prompt);
      await expect(policy.request('media', '', ['audio'])).resolves.toBe(false);
      expect(prompt).not.toHaveBeenCalled();
    });
  });

  describe('SessionPermissionPolicy.check', () => {
    it('reports promptable permissions as available until denied', async () => {
      const policy = new SessionPermissionPolicy(
        jest.fn().mockResolvedValue(false),
      );

      expect(policy.check('media', MEET, 'audio')).toBe(true);
      expect(policy.check('clipboard-read', MEET)).toBe(true);

      await policy.request('media', MEET, ['audio']);
      await policy.request('clipboard-read', MEET);

      expect(policy.check('media', MEET, 'audio')).toBe(false);
      expect(policy.check('media', MEET, 'video')).toBe(true);
      expect(policy.check('media', MEET, 'unknown')).toBe(false);
      expect(policy.check('clipboard-read', MEET)).toBe(false);
      expect(policy.check('clipboard-read', OTHER)).toBe(true);
    });

    it('reports idle detection and display capture only after a grant', async () => {
      const policy = new SessionPermissionPolicy(
        jest.fn().mockResolvedValue(true),
      );

      expect(policy.check('idle-detection', MEET)).toBe(false);
      expect(policy.check('display-capture', MEET)).toBe(false);

      await policy.request('idle-detection', MEET);

      expect(policy.check('idle-detection', MEET)).toBe(true);
      expect(policy.check('idle-detection', OTHER)).toBe(false);
      expect(policy.check('display-capture', MEET)).toBe(false);
      expect(policy.check('idle-detection', '')).toBe(false);
    });

    it('keeps device feature detection and denies the rest', () => {
      const policy = new SessionPermissionPolicy(jest.fn());

      expect(policy.check('notifications', MEET)).toBe(true);
      expect(policy.check('hid', MEET)).toBe(true);
      expect(policy.check('geolocation', MEET)).toBe(false);
      expect(policy.check('mediaKeySystem', MEET)).toBe(false);
    });
  });
});
