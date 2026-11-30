/**
 * Helpers for the application menu (src/lib/Menu.ts) that need no Electron, so
 * they can be tested on their own.
 */

interface MenuTemplateItem {
  visible?: boolean;
  submenu?: unknown;
  [key: string]: unknown;
}

/**
 * The template without the items marked `visible: false`, at every level.
 *
 * The native menu hides such items itself. The title bar drawn on Windows
 * (electron-react-titlebar) does not know the `visible` key and would show
 * them, so pairs of items meant as alternatives (the next and previous service
 * entries with their two shortcuts) appeared twice.
 */
export const withoutHiddenItems = <T extends MenuTemplateItem>(
  template: readonly T[],
): T[] =>
  template
    .filter(item => item.visible !== false)
    .map(item =>
      Array.isArray(item.submenu)
        ? { ...item, submenu: withoutHiddenItems(item.submenu) }
        : item,
    );
