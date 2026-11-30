import { autorun, observable, runInAction } from 'mobx';
import { DEFAULT_IS_TODO_FEATURE_ENABLED_BY_USER } from '../../../src/config';
import { firstLaunchTodosSettings } from '../../../src/features/todos/firstLaunch';

// mobx-localstorage as it behaves in the app: every setItem stores the value
// as JSON and, at once, hands every reader a new parsed object
jest.mock('mobx-localstorage', () => {
  const { observable: mockObservable, runInAction: mockRunInAction } =
    jest.requireActual('mobx');
  const boxes = new Map();
  const box = (key: string) => {
    if (!boxes.has(key)) {
      boxes.set(key, mockObservable.box(null, { deep: false }));
    }
    return boxes.get(key);
  };
  return {
    __esModule: true,
    default: {
      getItem: (key: string) => box(key).get(),
      setItem: (key: string, value: unknown) =>
        mockRunInAction(() => box(key).set(JSON.parse(JSON.stringify(value)))),
      clear: () => boxes.clear(),
    },
  };
});
function mockCreateDebugLogger() {
  return jest.fn();
}
jest.mock('../../../src/preload-safe-debug', () => mockCreateDebugLogger);
// The actions' schemas name DOM classes the node test environment lacks
jest.mock('../../../src/features/todos/actions', () => ({ todoActions: {} }));

const localStorage = jest.requireMock('mobx-localstorage').default;

describe('firstLaunchTodosSettings', () => {
  it('hides the panel on the first start and sets the feature default', () => {
    expect(firstLaunchTodosSettings({}, 0)).toStrictEqual({
      isFeatureEnabledByUser: DEFAULT_IS_TODO_FEATURE_ENABLED_BY_USER,
      isTodosPanelVisible: false,
    });
    expect(
      firstLaunchTodosSettings({ isFeatureEnabledByUser: true }, 1),
    ).toStrictEqual({ isTodosPanelVisible: false });
  });

  it('shows the panel on the second start', () => {
    expect(
      firstLaunchTodosSettings(
        { isFeatureEnabledByUser: true, isTodosPanelVisible: false },
        2,
      ),
    ).toStrictEqual({ isTodosPanelVisible: true });
  });

  it('writes nothing that is already there, and nothing from the third start on', () => {
    expect(
      firstLaunchTodosSettings(
        { isFeatureEnabledByUser: false, isTodosPanelVisible: false },
        1,
      ),
    ).toBeNull();
    expect(
      firstLaunchTodosSettings(
        { isFeatureEnabledByUser: true, isTodosPanelVisible: true },
        2,
      ),
    ).toBeNull();
    expect(
      firstLaunchTodosSettings(
        { isFeatureEnabledByUser: true, isTodosPanelVisible: false },
        3,
      ),
    ).toBeNull();
    expect(
      // Before the start counter is read
      firstLaunchTodosSettings({ isFeatureEnabledByUser: true }),
    ).toBeNull();
  });
});

describe('TodoStore._firstLaunchReaction', () => {
  const TodoStore = jest.requireActual<
    typeof import('../../../src/features/todos/store')
  >('../../../src/features/todos/store').default;

  let consoleError: jest.SpyInstance;
  beforeEach(() => {
    localStorage.clear();
    consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => consoleError.mockRestore());

  const converged = () =>
    !consoleError.mock.calls.some(call =>
      String(call[0]).includes("doesn't converge"),
    );

  it('the old reaction, which reads what it writes, does not converge once the start counter moves', () => {
    const stats = observable({ appStarts: 0 });
    // 7.2.6's body: reads the todos settings tracked, writes them every run.
    // The first run does not loop (it observes nothing yet while it writes);
    // a later run, here the start counter's, writes what it now observes
    const dispose = autorun(() => {
      const settings = localStorage.getItem('todos') || {};
      if (stats.appStarts <= 1) {
        localStorage.setItem('todos', {
          ...settings,
          isTodosPanelVisible: false,
        });
      }
    });
    expect(converged()).toBe(true);
    runInAction(() => {
      stats.appStarts = 1;
    });
    dispose();

    expect(converged()).toBe(false);
  });

  it('settles on a fresh profile, through the start counter and a user toggle', () => {
    const store = new TodoStore();
    const stats = observable({ appStarts: 0 });
    store.stores = { settings: { stats } };
    let runs = 0;
    const dispose = autorun(() => {
      runs += 1;
      store._firstLaunchReaction();
    });

    expect(store.settings).toStrictEqual({
      isFeatureEnabledByUser: DEFAULT_IS_TODO_FEATURE_ENABLED_BY_USER,
      isTodosPanelVisible: false,
    });
    expect(runs).toBe(1);

    // AppStore counts the start: one more run, nothing to write
    runInAction(() => {
      stats.appStarts = 1;
    });
    expect(runs).toBe(2);

    // The user opens the panel during the first start: it stays open
    store._toggleTodosPanel();
    expect(store.settings.isTodosPanelVisible).toBe(true);
    expect(runs).toBe(2);

    dispose();
    expect(converged()).toBe(true);
  });

  it('shows the panel once on the second start', () => {
    localStorage.setItem('todos', {
      isFeatureEnabledByUser: true,
      isTodosPanelVisible: false,
    });
    const store = new TodoStore();
    store.stores = {
      settings: { stats: observable({ appStarts: 2 }) },
    };
    const dispose = autorun(() => store._firstLaunchReaction());

    expect(store.settings.isTodosPanelVisible).toBe(true);
    dispose();
    expect(converged()).toBe(true);
  });
  test('ignores changes in the other settings groups (only the start counter re-runs it)', () => {
    const store = new TodoStore();
    const groups = observable({
      stats: { appStarts: 0 },
      service: { activeService: 'a' },
    });
    store.stores = {
      settings: {
        get stats() {
          return groups.stats;
        },
        get all() {
          return { stats: groups.stats, service: groups.service };
        },
      },
    };
    let runs = 0;
    const dispose = autorun(() => {
      runs += 1;
      store._firstLaunchReaction();
    });
    const before = runs;
    runInAction(() => {
      groups.service = { activeService: 'b' };
    });
    expect(runs).toBe(before);
    runInAction(() => {
      groups.stats = { appStarts: 1 };
    });
    expect(runs).toBe(before + 1);
    dispose();
  });
});
