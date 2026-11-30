import {
  defaultWindowBounds,
  resolveWindowBounds,
} from '../../src/electron/windowUtils';

jest.mock('electron', () => ({ screen: {} }));

const minimum = { width: 600, height: 500 };
const onScreen = () => true;
const offScreen = () => false;

describe('defaultWindowBounds', () => {
  it('takes 80 % of the work area, centred', () => {
    expect(
      defaultWindowBounds({ x: 0, y: 0, width: 1920, height: 1040 }, minimum),
    ).toStrictEqual({ x: 192, y: 104, width: 1536, height: 832 });
  });

  it('follows the origin of the work area', () => {
    expect(
      defaultWindowBounds({ x: 60, y: 30, width: 1000, height: 1000 }, minimum),
    ).toStrictEqual({ x: 160, y: 130, width: 800, height: 800 });
  });

  it('keeps the minimum size on a small display', () => {
    expect(
      defaultWindowBounds({ x: 0, y: 0, width: 700, height: 560 }, minimum),
    ).toStrictEqual({ x: 50, y: 30, width: 600, height: 500 });
  });

  it('never exceeds the work area', () => {
    expect(
      defaultWindowBounds({ x: 0, y: 0, width: 500, height: 400 }, minimum),
    ).toStrictEqual({ x: 0, y: 0, width: 500, height: 400 });
  });
});

describe('resolveWindowBounds', () => {
  const defaults = { x: 192, y: 104, width: 1536, height: 832 };

  it('uses the default when nothing is saved', () => {
    expect(
      resolveWindowBounds({ width: 1536, height: 832 }, defaults, onScreen),
    ).toStrictEqual(defaults);
  });

  it('keeps a saved state on a current display', () => {
    const saved = { x: 40, y: 60, width: 1200, height: 700 };
    expect(resolveWindowBounds(saved, defaults, onScreen)).toStrictEqual(saved);
  });

  it('keeps a saved state at the origin', () => {
    const saved = { x: 0, y: 0, width: 1200, height: 700 };
    expect(resolveWindowBounds(saved, defaults, onScreen)).toStrictEqual(saved);
  });

  it('uses the default for a state outside every display', () => {
    const saved = { x: 5000, y: 60, width: 1200, height: 700 };
    expect(resolveWindowBounds(saved, defaults, offScreen)).toStrictEqual(
      defaults,
    );
  });

  it('uses the default for the state the library resets to', () => {
    const reset = { x: 0, y: 0, width: 1536, height: 832 };
    expect(resolveWindowBounds(reset, defaults, onScreen)).toStrictEqual(
      defaults,
    );
  });
});
