import { DEFAULT_APP_SETTINGS } from '../../src/config';
import {
  COMMAND_LINE_TOGGLES,
  HAMSKET_GPU_SETTINGS,
  commandLineSwitchesToAppend,
} from '../../src/electron/gpuSwitches';

const given =
  (...names: string[]) =>
  (name: string) =>
    names.includes(name);

// The settings as stored: DEFAULT_APP_SETTINGS with some keys changed
const settings =
  (changes: Record<string, boolean> = {}) =>
  (setting: string) =>
    Boolean({ ...DEFAULT_APP_SETTINGS, ...changes }[setting]);

const HAMSKET_SWITCHES = [
  'ignore-gpu-blocklist',
  'disable-gpu-driver-bug-workarounds',
  'enable-gpu-rasterization',
  'enable-native-gpu-memory-buffers',
];
const BACKGROUND_SWITCHES = [
  'disable-renderer-backgrounding',
  'disable-background-timer-throttling',
  'disable-backgrounding-occluded-windows',
];

describe('COMMAND_LINE_TOGGLES', () => {
  it('maps the settings onto the switches checked against the shipped binary', () => {
    expect(
      Object.fromEntries(
        COMMAND_LINE_TOGGLES.map(toggle => [toggle.setting, toggle.switches]),
      ),
    ).toStrictEqual({
      gpuIgnoreBlocklist: ['ignore-gpu-blocklist'],
      gpuDisableDriverBugWorkarounds: ['disable-gpu-driver-bug-workarounds'],
      gpuRasterization: ['enable-gpu-rasterization'],
      gpuNativeMemoryBuffers: ['enable-native-gpu-memory-buffers'],
      gpuZeroCopy: ['enable-zero-copy'],
      noBackgroundThrottling: BACKGROUND_SWITCHES,
    });
  });

  it('has a boolean default for every toggle: the Hamsket four on, the rest off', () => {
    for (const { setting } of COMMAND_LINE_TOGGLES) {
      expect(typeof DEFAULT_APP_SETTINGS[setting]).toBe('boolean');
      expect(DEFAULT_APP_SETTINGS[setting]).toBe(
        HAMSKET_GPU_SETTINGS.includes(setting),
      );
    }
  });
});

describe('commandLineSwitchesToAppend', () => {
  it('adds the Hamsket set by default with hardware acceleration on', () => {
    expect(
      commandLineSwitchesToAppend({
        hardwareAcceleration: true,
        isOn: settings(),
        hasSwitch: given(),
      }),
    ).toStrictEqual(HAMSKET_SWITCHES);
  });

  it('adds every switch whose setting is on', () => {
    expect(
      commandLineSwitchesToAppend({
        hardwareAcceleration: true,
        isOn: settings({ gpuZeroCopy: true, noBackgroundThrottling: true }),
        hasSwitch: given(),
      }),
    ).toStrictEqual([
      ...HAMSKET_SWITCHES,
      'enable-zero-copy',
      ...BACKGROUND_SWITCHES,
    ]);
  });

  it('leaves out a switch whose setting is off', () => {
    const switches = commandLineSwitchesToAppend({
      hardwareAcceleration: true,
      isOn: settings({ gpuIgnoreBlocklist: false, gpuRasterization: false }),
      hasSwitch: given(),
    });
    expect(switches).toStrictEqual([
      'disable-gpu-driver-bug-workarounds',
      'enable-native-gpu-memory-buffers',
    ]);
  });

  it('adds no GPU switch with hardware acceleration off, the others still', () => {
    expect(
      commandLineSwitchesToAppend({
        hardwareAcceleration: false,
        isOn: settings({ gpuZeroCopy: true }),
        hasSwitch: given(),
      }),
    ).toStrictEqual([]);
    expect(
      commandLineSwitchesToAppend({
        hardwareAcceleration: false,
        isOn: settings({ noBackgroundThrottling: true }),
        hasSwitch: given(),
      }),
    ).toStrictEqual(BACKGROUND_SWITCHES);
  });

  it('adds no GPU switch when the command line has --disable-gpu', () => {
    expect(
      commandLineSwitchesToAppend({
        hardwareAcceleration: true,
        isOn: settings(),
        hasSwitch: given('disable-gpu'),
      }),
    ).toStrictEqual([]);
  });

  it('leaves out a switch the command line already has', () => {
    expect(
      commandLineSwitchesToAppend({
        hardwareAcceleration: true,
        isOn: settings({ noBackgroundThrottling: true }),
        hasSwitch: given(
          'ignore-gpu-blocklist',
          'disable-background-timer-throttling',
        ),
      }),
    ).toStrictEqual([
      'disable-gpu-driver-bug-workarounds',
      'enable-gpu-rasterization',
      'enable-native-gpu-memory-buffers',
      'disable-renderer-backgrounding',
      'disable-backgrounding-occluded-windows',
    ]);
  });

  it('leaves out a switch whose opposite the command line has', () => {
    const switches = commandLineSwitchesToAppend({
      hardwareAcceleration: true,
      isOn: settings(),
      hasSwitch: given('disable-gpu-rasterization'),
    });
    expect(switches).not.toContain('enable-gpu-rasterization');
    expect(switches).toContain('ignore-gpu-blocklist');
  });
});
