import {
  GPU_SWITCHES,
  gpuSwitchesToAppend,
} from '../../src/electron/gpuSwitches';

const given =
  (...names: string[]) =>
  (name: string) =>
    names.includes(name);

describe('GPU_SWITCHES', () => {
  it('is the Hamsket launcher set, in the current Chromium spelling', () => {
    expect(GPU_SWITCHES).toStrictEqual([
      'ignore-gpu-blocklist',
      'disable-gpu-driver-bug-workarounds',
      'enable-gpu-rasterization',
      'enable-native-gpu-memory-buffers',
    ]);
  });
});

describe('gpuSwitchesToAppend', () => {
  it('adds the whole set with hardware acceleration on', () => {
    expect(
      gpuSwitchesToAppend({ hardwareAcceleration: true, hasSwitch: given() }),
    ).toStrictEqual([...GPU_SWITCHES]);
  });

  it('adds nothing with hardware acceleration off in the settings', () => {
    expect(
      gpuSwitchesToAppend({ hardwareAcceleration: false, hasSwitch: given() }),
    ).toStrictEqual([]);
  });

  it('adds nothing when the command line has --disable-gpu', () => {
    expect(
      gpuSwitchesToAppend({
        hardwareAcceleration: true,
        hasSwitch: given('disable-gpu'),
      }),
    ).toStrictEqual([]);
  });

  it('leaves out a switch the command line already has', () => {
    expect(
      gpuSwitchesToAppend({
        hardwareAcceleration: true,
        hasSwitch: given('ignore-gpu-blocklist'),
      }),
    ).not.toContain('ignore-gpu-blocklist');
  });

  it('leaves out a switch whose opposite the command line has', () => {
    const switches = gpuSwitchesToAppend({
      hardwareAcceleration: true,
      hasSwitch: given('disable-gpu-rasterization'),
    });
    expect(switches).not.toContain('enable-gpu-rasterization');
    expect(switches).toContain('ignore-gpu-blocklist');
  });
});
