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

// No workspace active: the tab bar shows all services, or only the
// enabled ones when the disabled services are hidden
function buildReorderStore(showDisabledServices: boolean) {
  const all = [
    { id: 'inoreader', isEnabled: true, order: 0 },
    { id: 'whatsapp-business', isEnabled: false, order: 1 },
    { id: 'chatgpt', isEnabled: true, order: 2 },
    { id: 'claude', isEnabled: true, order: 3 },
    { id: 'telegram', isEnabled: false, order: 4 },
    { id: 'dragos.d', isEnabled: true, order: 5 },
  ];
  const store = Object.create(ServicesStore.prototype) as ServicesStoreClass;
  Object.defineProperty(store, 'all', { value: all });
  Object.defineProperty(store, 'allDisplayed', {
    value: showDisabledServices
      ? [...all]
      : all.filter(service => service.isEnabled),
  });
  const execute = jest.fn();
  const patch = jest.fn();
  Object.defineProperty(store, 'reorderServicesRequest', {
    value: { execute },
  });
  Object.defineProperty(store, 'allServicesRequest', {
    value: { patch },
  });
  return { store, all, execute, patch };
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

  describe('_reorderService', () => {
    it('maps the tab indices past hidden disabled services', () => {
      const { store, all, execute, patch } = buildReorderStore(false);

      // dragos.d is the fourth tab shown (3), dropped on chatgpt's (1)
      store._reorderService({ oldIndex: 3, newIndex: 1 });

      const expected = {
        inoreader: 0,
        'whatsapp-business': 1,
        'dragos.d': 2,
        chatgpt: 3,
        claude: 4,
        telegram: 5,
      };
      expect(execute).toHaveBeenCalledWith(expected);
      expect(all.map(service => service.id)).toStrictEqual(
        Object.keys(expected),
      );
      // The patch writes the same order into the services' data
      const data = all.map(service => ({ ...service }));
      patch.mock.calls[0][0](data);
      expect(data.map(service => [service.id, service.order])).toStrictEqual(
        Object.entries(expected),
      );
    });

    it('uses the indices as they are when the disabled services are shown', () => {
      const { store, execute } = buildReorderStore(true);

      store._reorderService({ oldIndex: 5, newIndex: 3 });

      expect(execute).toHaveBeenCalledWith({
        inoreader: 0,
        'whatsapp-business': 1,
        chatgpt: 2,
        'dragos.d': 3,
        claude: 4,
        telegram: 5,
      });
    });

    it('sends nothing for a drop in place', () => {
      const { store, execute, patch } = buildReorderStore(false);

      store._reorderService({ oldIndex: 2, newIndex: 2 });

      expect(execute).not.toHaveBeenCalled();
      expect(patch).not.toHaveBeenCalled();
    });
  });
});
