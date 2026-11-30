/**
 * The Chromium switches this fork turns on for the GPU: the set the operator
 * runs Hamsket with (the Hamsket launcher in the sandbox-infra repository,
 * sources/hamsket/tools/Hamsket.bat line 4; the first is also set in Hamsket's
 * own electron/main.js line 70). Set in the main process before the app is
 * ready, so they apply however the executable is started.
 *
 * Nothing here imports Electron, so it can be tested on its own; src/index.ts
 * applies it.
 */
export const GPU_SWITCHES: readonly string[] = [
  // Use the GPU even where Chromium's blocklist marks the driver as unsafe (it
  // hides working GPUs, such as GPU-P in a VM). Hamsket's spelling
  // `ignore-gpu-blacklist` is gone from Chromium; this is its new name.
  'ignore-gpu-blocklist',
  // Leave out Chromium's workarounds for known driver bugs
  'disable-gpu-driver-bug-workarounds',
  // Rasterize on the GPU (Chromium's default by now, kept so it stays on)
  'enable-gpu-rasterization',
  // Native GPU memory buffers (Chromium uses them on Linux only)
  'enable-native-gpu-memory-buffers',
];

// A switch the user passes that says the opposite of one of ours
const OPPOSITES: Readonly<Record<string, string>> = {
  'enable-gpu-rasterization': 'disable-gpu-rasterization',
};

/**
 * The switches of GPU_SWITCHES to add to the command line: none when hardware
 * acceleration is off (Ferdium's setting, or `--disable-gpu` given by the
 * user), and never one the user already passed, or its opposite.
 */
export const gpuSwitchesToAppend = ({
  hardwareAcceleration,
  hasSwitch,
}: {
  hardwareAcceleration: boolean;
  hasSwitch: (name: string) => boolean;
}): string[] => {
  if (!hardwareAcceleration || hasSwitch('disable-gpu')) {
    return [];
  }
  return GPU_SWITCHES.filter(name => {
    const opposite = OPPOSITES[name];
    return !hasSwitch(name) && !(opposite && hasSwitch(opposite));
  });
};
