import type ServicesStoreClass from '../../src/stores/ServicesStore';

function mockCreateDebugLogger() {
  return jest.fn();
}

function mockFilterServicesByActiveWorkspace<T>(services: T): T {
  return services;
}

jest.mock('electron', () => ({
  ipcRenderer: {
    invoke: jest.fn(),
    on: jest.fn(),
    send: jest.fn(),
  },
  shell: {
    openExternal: jest.fn(),
  },
}));

jest.mock('../../src/environment-remote', () => ({
  ferdiumVersion: 'test-version',
  userDataRecipesPath: (...segments: string[]) => segments.join('/'),
}));

jest.mock('../../src/features/workspaces', () => ({
  workspaceStore: {
    filterServicesByActiveWorkspace: mockFilterServicesByActiveWorkspace,
  },
}));
jest.mock('../../src/preload-safe-debug', () => mockCreateDebugLogger);

const ServicesStore = jest.requireActual<
  typeof import('../../src/stores/ServicesStore')
>('../../src/stores/ServicesStore').default;

function buildStoreWithActiveService(active: unknown) {
  const store = Object.create(ServicesStore.prototype) as ServicesStoreClass;
  Object.defineProperty(store, 'active', { value: active });
  store._focusActiveService = jest.fn();
  return store;
}

describe('ServicesStore', () => {
  it('clears UserAgent webview reference when detaching a service', () => {
    const store = Object.create(ServicesStore.prototype) as ServicesStoreClass;
    const userAgentModel = {
      setWebviewReference: jest.fn(),
    };
    const service = {
      isAttached: true,
      userAgentModel,
      webview: { id: 'webview' },
    };

    store._detachService({ service });

    expect(userAgentModel.setWebviewReference).toHaveBeenCalledWith(null);
    expect(service.webview).toBeNull();
    expect(service.isAttached).toBe(false);
  });

  describe('_focusServiceReaction', () => {
    beforeEach(() => {
      jest.useFakeTimers();
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it('waits for the new service to be rendered before focusing it', () => {
      const store = buildStoreWithActiveService({ id: 'service' });

      store._focusServiceReaction();

      expect(store._focusActiveService).not.toHaveBeenCalled();

      jest.runAllTimers();

      expect(store._focusActiveService).toHaveBeenCalledTimes(1);
    });

    it('does not focus anything when no service is active', () => {
      const store = buildStoreWithActiveService(null);

      store._focusServiceReaction();
      jest.runAllTimers();

      expect(store._focusActiveService).not.toHaveBeenCalled();
    });
  });

  describe('_awake', () => {
    const now = 1_000_000_000;

    function buildStoreWithSettings(app: Record<string, unknown>) {
      const store = Object.create(
        ServicesStore.prototype,
      ) as ServicesStoreClass;
      const service = {
        name: 'service',
        lastUsed: 0,
        lastHibernated: now - 1000,
        isHibernationRequested: true,
      };
      Object.defineProperty(store, 'stores', {
        value: { settings: { all: { app } } },
      });
      store.one = jest.fn().mockReturnValue(service);
      return { store, service };
    }

    beforeEach(() => {
      jest.spyOn(Date, 'now').mockReturnValue(now);
    });

    afterEach(() => {
      jest.restoreAllMocks();
    });

    it('hibernates again after the wake-up strategy when the settings are strings', () => {
      const { store, service } = buildStoreWithSettings({
        hibernationStrategy: '600',
        wakeUpHibernationStrategy: '60',
        wakeUpHibernationSplay: false,
      });

      store._awake({ serviceId: 'service', automatic: true });

      // lastUsed is set so that the 600 s hibernation timer fires after 60 s
      expect(now - service.lastUsed).toBe(540_000);
      expect(service.isHibernationRequested).toBe(false);
      expect(service.lastHibernated).toBeNull();
    });

    it('falls back to the main strategy when the wake-up strategy is 0', () => {
      const { store, service } = buildStoreWithSettings({
        hibernationStrategy: '300',
        wakeUpHibernationStrategy: '0',
        wakeUpHibernationSplay: false,
      });

      store._awake({ serviceId: 'service', automatic: true });

      expect(service.lastUsed).toBe(now);
    });
  });
});
