import { KEEP_WS_LOADED_USID } from '../../src/config';
import { moveDisplayedEntry } from '../../src/helpers/reorder-helpers';

const KEEP = KEEP_WS_LOADED_USID;

// The operator's set: 13 services, 'totem' holds 10 of them, 'work' and 'void'
// the other three, interleaved in the global order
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

const shown = (list: readonly string[]) => list.filter(id => id !== KEEP);

describe('moveDisplayedEntry in a workspace', () => {
  it.each([
    ['at the front', [KEEP, ...TOTEM]],
    ['in the middle', [...TOTEM.slice(0, 4), KEEP, ...TOTEM.slice(4)]],
    ['at the end', [...TOTEM, KEEP]],
    ['absent', [...TOTEM]],
  ])('moves dragos.d up two places with the marker %s', (_where, stored) => {
    // dragos.d is the ninth tab (index 8), dropped on Instagram's place (6)
    const result = moveDisplayedEntry(stored, shown(stored), 8, 6);

    expect(shown(result!)).toStrictEqual([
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
    ]);
    // The marker stays once, next to the neighbours it had
    expect(result!.filter(id => id === KEEP)).toHaveLength(
      stored.includes(KEEP) ? 1 : 0,
    );
    expect(result!.length).toBe(stored.length);
  });

  it('the plain splice upstream used moves another service when the marker is in front', () => {
    // What 7.2.6 did: the tab indices applied to the stored list
    const stored = [KEEP, ...TOTEM];
    const spliced = [...stored];
    spliced.splice(6, 0, spliced.splice(8, 1)[0]);

    // LinkedIn Messaging moved, dragos.d stayed: the reported bug
    expect(shown(spliced).indexOf('dragos.d')).toBe(8);
    expect(shown(spliced).indexOf('linkedin')).toBe(5);
  });

  it('moves a service down behind the tab it is dropped on', () => {
    const stored = [KEEP, ...TOTEM];
    const result = moveDisplayedEntry(stored, shown(stored), 0, 3);

    expect(result).toStrictEqual([
      KEEP,
      'chatgpt',
      'claude',
      'gemini',
      'inoreader',
      ...TOTEM.slice(4),
    ]);
  });

  it('moves to the first and the last place', () => {
    const stored = [...TOTEM.slice(0, 5), KEEP, ...TOTEM.slice(5)];

    expect(
      shown(moveDisplayedEntry(stored, shown(stored), 9, 0)!),
    ).toStrictEqual(['lyca', ...TOTEM.slice(0, 9)]);
    expect(
      shown(moveDisplayedEntry(stored, shown(stored), 0, 9)!),
    ).toStrictEqual([...TOTEM.slice(1), 'inoreader']);
  });

  it('leaves ids of services that are gone where they are', () => {
    const stored = ['inoreader', 'gone-1', 'chatgpt', 'claude', 'gone-2'];
    const displayed = ['inoreader', 'chatgpt', 'claude'];

    expect(moveDisplayedEntry(stored, displayed, 2, 0)).toStrictEqual([
      'claude',
      'inoreader',
      'gone-1',
      'chatgpt',
      'gone-2',
    ]);
  });

  it('moves one copy of a service that is in the list twice', () => {
    const stored = ['a', 'b', 'a', 'c'];

    expect(moveDisplayedEntry(stored, stored, 2, 0)).toStrictEqual([
      'a',
      'a',
      'b',
      'c',
    ]);
  });

  it('does not change the input', () => {
    const stored = [KEEP, ...TOTEM];
    const copy = [...stored];
    moveDisplayedEntry(stored, shown(stored), 8, 6);

    expect(stored).toStrictEqual(copy);
  });
});

describe('moveDisplayedEntry without a workspace', () => {
  interface FakeService {
    id: string;
    isEnabled: boolean;
  }
  const service = (id: string, isEnabled = true): FakeService => ({
    id,
    isEnabled,
  });
  // The global order with two disabled services
  const all = [
    service('inoreader'),
    service('whatsapp-business', false),
    service('chatgpt'),
    service('claude'),
    service('telegram', false),
    service('dragos.d'),
  ];
  const ids = (list: readonly FakeService[] | null) =>
    list!.map(entry => entry.id);

  it('maps the tab indices past hidden disabled services', () => {
    const enabled = all.filter(entry => entry.isEnabled);

    // dragos.d (tab 3) up two places, onto chatgpt (tab 1)
    expect(ids(moveDisplayedEntry(all, enabled, 3, 1))).toStrictEqual([
      'inoreader',
      'whatsapp-business',
      'dragos.d',
      'chatgpt',
      'claude',
      'telegram',
    ]);
    // inoreader (tab 0) down onto claude (tab 2)
    expect(ids(moveDisplayedEntry(all, enabled, 0, 2))).toStrictEqual([
      'whatsapp-business',
      'chatgpt',
      'claude',
      'inoreader',
      'telegram',
      'dragos.d',
    ]);
  });

  it('uses the indices as they are when the disabled services are shown', () => {
    expect(ids(moveDisplayedEntry(all, all, 5, 3))).toStrictEqual([
      'inoreader',
      'whatsapp-business',
      'chatgpt',
      'dragos.d',
      'claude',
      'telegram',
    ]);
  });
});

describe('moveDisplayedEntry refuses what it cannot map', () => {
  it('returns null for a drop in place and indices out of range', () => {
    expect(moveDisplayedEntry(TOTEM, TOTEM, 3, 3)).toBeNull();
    expect(moveDisplayedEntry(TOTEM, TOTEM, -1, 3)).toBeNull();
    expect(moveDisplayedEntry(TOTEM, TOTEM, 3, 10)).toBeNull();
    expect(moveDisplayedEntry(TOTEM, TOTEM, 1.5, 3)).toBeNull();
    expect(moveDisplayedEntry([], [], 0, 0)).toBeNull();
  });

  it('returns null when the shown list is not the stored one minus entries', () => {
    // Reordered, or holding an entry the list does not have
    expect(
      moveDisplayedEntry(['a', 'b', 'c'], ['b', 'a', 'c'], 0, 2),
    ).toBeNull();
    expect(moveDisplayedEntry(['a', 'b'], ['a', 'b', 'x'], 0, 1)).toBeNull();
  });
});
