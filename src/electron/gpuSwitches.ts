/**
 * The Chromium command-line switches this fork can turn on, each behind a
 * setting (Settings > Advanced). They are added in the main process before the
 * app is ready, so they apply however the executable is started, and a change
 * takes effect at the next start (the settings screen offers the restart).
 *
 * The first four are the set the operator runs Hamsket with (the Hamsket
 * launcher in the sandbox-infra repository, sources/hamsket/tools/Hamsket.bat
 * line 4; the first is also set in Hamsket's own electron/main.js line 70) and
 * are on by default. The others are off by default, which is Chromium's own
 * behaviour. Every name is checked against the shipped Electron binary (a
 * switch Chromium does not know is ignored without a word); none weakens the
 * renderer sandbox, site isolation or web security.
 *
 * Nothing here imports Electron, so it can be tested on its own; src/index.ts
 * applies it with the defaults of DEFAULT_APP_SETTINGS (src/config.ts).
 */
export interface CommandLineToggle {
  /** The key in the app settings (src/config.ts DEFAULT_APP_SETTINGS) */
  setting: string;
  /** The switches it adds when on */
  switches: readonly string[];
  /** Added only with hardware acceleration on */
  needsGpu: boolean;
}

export const COMMAND_LINE_TOGGLES: readonly CommandLineToggle[] = [
  {
    // Use the GPU even where Chromium's blocklist marks the driver as unsafe
    // (it hides working GPUs, such as GPU-P in a VM). Hamsket's spelling
    // `ignore-gpu-blacklist` is gone from Chromium; this is its new name.
    setting: 'gpuIgnoreBlocklist',
    switches: ['ignore-gpu-blocklist'],
    needsGpu: true,
  },
  {
    // Leave out Chromium's workarounds for known driver bugs
    setting: 'gpuDisableDriverBugWorkarounds',
    switches: ['disable-gpu-driver-bug-workarounds'],
    needsGpu: true,
  },
  {
    // Rasterize on the GPU (Chromium's default by now, kept so it stays on)
    setting: 'gpuRasterization',
    switches: ['enable-gpu-rasterization'],
    needsGpu: true,
  },
  {
    // Native GPU memory buffers (Chromium uses them on Linux only)
    setting: 'gpuNativeMemoryBuffers',
    switches: ['enable-native-gpu-memory-buffers'],
    needsGpu: true,
  },
  {
    // Raster straight into GPU memory instead of copying each tile from
    // shared memory (chrome://gpu then lists Zero-copy; a gain is not
    // measured)
    setting: 'gpuZeroCopy',
    switches: ['enable-zero-copy'],
    needsGpu: true,
  },
  {
    // Services keep their full pace while Ferdium is minimised, in the tray or
    // covered: no lower process priority, no throttled timers (the 2-second
    // unread poll and the services' own), costing CPU and battery. Measured
    // minimised: a 100 ms timer in the main window ran 6 times in 5 s
    // without these, 50 times with them
    setting: 'noBackgroundThrottling',
    switches: [
      'disable-renderer-backgrounding',
      'disable-background-timer-throttling',
      'disable-backgrounding-occluded-windows',
    ],
    needsGpu: false,
  },
];

/** The four GPU switches of the Hamsket launcher, on by default */
export const HAMSKET_GPU_SETTINGS: readonly string[] = [
  'gpuIgnoreBlocklist',
  'gpuDisableDriverBugWorkarounds',
  'gpuRasterization',
  'gpuNativeMemoryBuffers',
];

// A switch the user passes that says the opposite of one of ours
const OPPOSITES: Readonly<Record<string, string>> = {
  'enable-gpu-rasterization': 'disable-gpu-rasterization',
};

/**
 * The switches to add to the command line: those of the toggles that are on,
 * none that needs the GPU when hardware acceleration is off (Ferdium's
 * setting, or `--disable-gpu` given by the user), and never one the user
 * already passed, or its opposite.
 */
export const commandLineSwitchesToAppend = ({
  hardwareAcceleration,
  isOn,
  hasSwitch,
}: {
  hardwareAcceleration: boolean;
  isOn: (setting: string) => boolean;
  hasSwitch: (name: string) => boolean;
}): string[] => {
  const gpu = hardwareAcceleration && !hasSwitch('disable-gpu');
  return COMMAND_LINE_TOGGLES.filter(
    toggle => (gpu || !toggle.needsGpu) && isOn(toggle.setting),
  )
    .flatMap(toggle => toggle.switches)
    .filter(name => {
      const opposite = OPPOSITES[name];
      return !hasSwitch(name) && !(opposite && hasSwitch(opposite));
    });
};
