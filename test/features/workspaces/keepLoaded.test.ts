import { observable } from 'mobx';
import { KEEP_WS_LOADED_USID } from '../../../src/config';
import { normalizeWorkspaceServices } from '../../../src/features/workspaces/keepLoaded';
import Workspace from '../../../src/features/workspaces/models/Workspace';

const KEEP = KEEP_WS_LOADED_USID;
const countKeep = (list: readonly string[]) =>
  list.filter(id => id === KEEP).length;

describe('normalizeWorkspaceServices', () => {
  it('heals a list read with the marker stored several times', () => {
    expect(
      normalizeWorkspaceServices([KEEP, KEEP, 'proton', 'messenger', KEEP]),
    ).toStrictEqual([KEEP, 'proton', 'messenger']);
    expect(normalizeWorkspaceServices(['a', 'b'])).toStrictEqual(['a', 'b']);
  });

  it('keeps the real service ids and their order, duplicates included', () => {
    expect(
      normalizeWorkspaceServices(['b', KEEP, 'a', 'b', KEEP], true),
    ).toStrictEqual(['b', 'a', 'b', KEEP]);
  });

  it('stores the marker once when the workspace is kept loaded', () => {
    expect(normalizeWorkspaceServices(['a', KEEP], true)).toStrictEqual([
      'a',
      KEEP,
    ]);
    expect(normalizeWorkspaceServices(['a'], true)).toStrictEqual(['a', KEEP]);
  });

  it('removes every copy when the workspace is not kept loaded', () => {
    expect(normalizeWorkspaceServices([KEEP, 'a', KEEP], false)).toStrictEqual([
      'a',
    ]);
  });

  it('does not change the list it is given and accepts none', () => {
    const list = ['a', KEEP, KEEP];
    normalizeWorkspaceServices(list, true);
    expect(list).toStrictEqual(['a', KEEP, KEEP]);
    expect(normalizeWorkspaceServices(null)).toStrictEqual([]);
  });
});

describe('normalizeWorkspaceServices with MobX arrays', () => {
  it('reads an observable array like a plain one', () => {
    const services = observable.array(['a', KEEP, 'b', KEEP]);
    expect(normalizeWorkspaceServices(services)).toStrictEqual([
      'a',
      KEEP,
      'b',
    ]);
    expect(normalizeWorkspaceServices(services, true)).toStrictEqual([
      'a',
      'b',
      KEEP,
    ]);
  });
});

describe('Workspace', () => {
  it('saved again and again with keep loaded on holds the marker once', () => {
    let stored = new Workspace({ id: 'w', name: 'totem', services: ['a'] });
    for (let i = 0; i < 3; i += 1) {
      // What the edit form hands over: the stored list plus its toggle
      const formServices = [...stored.services];
      const saved = new Workspace({
        saving: true,
        id: 'w',
        name: 'totem',
        services: formServices,
        keepLoaded: true,
      });
      expect(formServices).toStrictEqual([...stored.services]);
      // What the server sends back is what was saved
      stored = new Workspace({ id: 'w', services: [...saved.services] });
    }
    expect(countKeep(stored.services)).toBe(1);
    expect(stored.services.filter(id => id !== KEEP)).toStrictEqual(['a']);
  });

  it('heals a workspace loaded with the marker three times', () => {
    const workspace = new Workspace({
      id: 'w',
      services: [KEEP, KEEP, 'proton', 'messenger', 'whatsapp', KEEP],
    });
    expect([...workspace.services]).toStrictEqual([
      KEEP,
      'proton',
      'messenger',
      'whatsapp',
    ]);
  });
});
