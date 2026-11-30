import { autorun, computed, observable, runInAction } from 'mobx';
import { KEEP_WS_LOADED_USID } from '../../../src/config';

const mockUpdateWorkspace = jest.fn();

jest.mock('../../../src/features/workspaces/api', () => ({
  getUserWorkspacesRequest: { result: [], wasExecuted: true },
  createWorkspaceRequest: {},
  deleteWorkspaceRequest: {},
  updateWorkspaceRequest: {
    execute: (workspace: { name: string; services: string[] }) => {
      // What workspaceApi.updateWorkspace sends: PUT /workspace/:id
      mockUpdateWorkspace({
        name: workspace.name,
        services: [...workspace.services],
      });
      return { promise: Promise.resolve(workspace) };
    },
  },
}));
function mockCreateDebugLogger() {
  return jest.fn();
}
jest.mock('../../../src/preload-safe-debug', () => mockCreateDebugLogger);

const WorkspacesStore = jest.requireActual<
  typeof import('../../../src/features/workspaces/store')
>('../../../src/features/workspaces/store').default;
const Workspace = jest.requireActual<
  typeof import('../../../src/features/workspaces/models/Workspace')
>('../../../src/features/workspaces/models/Workspace').default;

const KEEP = KEEP_WS_LOADED_USID;

// The operator's set: 13 services in this global order, 'totem' holds 10
const GLOBAL = [
  'inoreader',
  'chatgpt',
  'whatsapp-business',
  'claude',
  'gemini',
  'bitthief',
  'messenger',
  'instagram',
  'telegram',
  'threads',
  'linkedin',
  'dragos.d',
  'lyca',
];
const TOTEM = [
  'inoreader',
  'chatgpt',
  'claude',
  'gemini',
  'messenger',
  'instagram',
  'threads',
  'linkedin',
  'dragos.d',
  'lyca',
];

const setUp = (totemServices: string[]) => {
  const all = observable(
    GLOBAL.map((id, order) => ({ id, order, isEnabled: true })),
  );
  const store = new WorkspacesStore();
  const totem = new Workspace({
    id: 'totem',
    name: 'totem',
    services: totemServices,
  });
  const servicesStore = {
    one: (id: string) => all.find(service => service.id === id),
    reorderServicesRequest: { execute: jest.fn() },
  };
  runInAction(() => {
    store.isFeatureActive = true;
    store.activeWorkspace = totem;
  });
  // What the tab bar gets: ServicesStore.allDisplayed with a workspace active
  const allDisplayed = computed(() =>
    store.filterServicesByActiveWorkspace(all),
  );
  Object.defineProperty(servicesStore, 'allDisplayed', {
    get: () => allDisplayed.get(),
  });
  store.stores = { services: servicesStore };
  return { store, totem, all, allDisplayed, servicesStore };
};

const tabIds = (list: readonly { id: string }[]) => list.map(s => s.id);

describe('WorkspacesStore.reorderServicesOfActiveWorkspace', () => {
  beforeEach(() => mockUpdateWorkspace.mockClear());

  it.each([
    ['at the front', [KEEP, ...TOTEM]],
    ['at the end', [...TOTEM, KEEP]],
  ])(
    'moves dragos.d up two tabs with the marker %s, shown at once and saved',
    async (_where, stored) => {
      const { store, totem, all, allDisplayed, servicesStore } = setUp(stored);
      const seen: string[][] = [];
      const dispose = autorun(() => seen.push(tabIds(allDisplayed.get())));

      const done = store.reorderServicesOfActiveWorkspace({
        oldIndex: 8,
        newIndex: 6,
      });

      const expected = [
        'inoreader',
        'chatgpt',
        'claude',
        'gemini',
        'messenger',
        'instagram',
        'dragos.d',
        'threads',
        'linkedin',
        'lyca',
      ];
      // The tab bar's list changed before the request came back
      expect(seen).toHaveLength(2);
      expect(seen[1]).toStrictEqual(expected);
      await done;
      dispose();

      // Saved the way upstream saves a workspace, the marker kept once
      expect(mockUpdateWorkspace).toHaveBeenCalledTimes(1);
      const saved = mockUpdateWorkspace.mock.calls[0][0];
      expect(saved.name).toBe('totem');
      expect(saved.services.filter(id => id !== KEEP)).toStrictEqual(expected);
      expect(saved.services.filter(id => id === KEEP)).toHaveLength(1);
      expect([...totem.services]).toStrictEqual(saved.services);
      // The global order and the other workspaces' services are not touched
      expect(tabIds(all)).toStrictEqual(GLOBAL);
      expect(
        servicesStore.reorderServicesRequest.execute,
      ).not.toHaveBeenCalled();
    },
  );

  it('does nothing for a drop in place or without an active workspace', async () => {
    const { store } = setUp([KEEP, ...TOTEM]);
    await store.reorderServicesOfActiveWorkspace({ oldIndex: 3, newIndex: 3 });
    runInAction(() => {
      store.activeWorkspace = undefined;
    });
    await store.reorderServicesOfActiveWorkspace({ oldIndex: 1, newIndex: 3 });

    expect(mockUpdateWorkspace).not.toHaveBeenCalled();
  });
});
