import { screen } from 'electron';

export default function isPositionValid(position: {
  x: number;
  y: number;
}): boolean {
  const displays = screen.getAllDisplays();
  const { x, y } = position;
  return displays.some(
    ({ workArea }) =>
      x >= workArea.x &&
      x <= workArea.x + workArea.width &&
      y >= workArea.y &&
      y <= workArea.y + workArea.height,
  );
}

interface Size {
  width: number;
  height: number;
}

interface Bounds extends Size {
  x: number;
  y: number;
}

// Share of the work area the main window takes when nothing is saved
const DEFAULT_WINDOW_SHARE = 0.8;

const defaultLength = (available: number, minimum: number): number =>
  Math.min(
    available,
    Math.max(minimum, Math.round(available * DEFAULT_WINDOW_SHARE)),
  );

/**
 * The default place of the main window: about 80 % of the work area, centred,
 * never smaller than the minimum size of the window and never larger than the
 * work area.
 */
export function defaultWindowBounds(workArea: Bounds, minimum: Size): Bounds {
  const width = defaultLength(workArea.width, minimum.width);
  const height = defaultLength(workArea.height, minimum.height);
  return {
    x: workArea.x + Math.round((workArea.width - width) / 2),
    y: workArea.y + Math.round((workArea.height - height) / 2),
    width,
    height,
  };
}

/**
 * The state to write instead of the saved one when the window was closed
 * while minimized: a minimized window does not report that it was maximized,
 * so the saved state says it was not. `undefined` when nothing is to change.
 */
export function maximizedStateAfterMinimize<T extends Record<string, unknown>>(
  saved: T,
  closedMinimized: boolean,
  wasMaximized: boolean,
): T | undefined {
  if (!closedMinimized || !wasMaximized || saved.isMaximized === true) {
    return undefined;
  }
  return { ...saved, isMaximized: true };
}

/**
 * The saved window state, or the default when there is none to use: nothing
 * saved yet, a position on no current display, or the state the window state
 * library hands back after it dropped a window that no longer fits a display
 * (the default size at 0,0).
 */
export function resolveWindowBounds(
  saved: Partial<Bounds>,
  defaults: Bounds,
  isValidPosition: (position: { x: number; y: number }) => boolean,
): Bounds {
  const { x, y, width, height } = saved;
  if (
    !Number.isInteger(x) ||
    !Number.isInteger(y) ||
    !Number.isInteger(width) ||
    !Number.isInteger(height)
  ) {
    return defaults;
  }

  const bounds = { x, y, width, height } as Bounds;
  const wasReset =
    bounds.x === 0 &&
    bounds.y === 0 &&
    bounds.width === defaults.width &&
    bounds.height === defaults.height;
  if (wasReset || !isValidPosition(bounds)) {
    return defaults;
  }

  return bounds;
}
