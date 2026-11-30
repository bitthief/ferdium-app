/**
 * Applies a drag in the tab bar to the list the order is stored in.
 *
 * The tab bar shows `displayed`, which is the stored list without the entries
 * it does not show: in a workspace the "keep loaded" marker and ids of
 * services that are gone, without a workspace the disabled services when they
 * are hidden. The drag's indices count tabs, so they are indices into
 * `displayed`, not into `stored`.
 *
 * The rule: exactly the dragged entry moves in the stored list. It goes in
 * front of the tab it was dropped on when dragged up, behind it when dragged
 * down; every other entry, shown or not, keeps its order. That is the move
 * the user saw, and the hidden entries stay next to the neighbours they had.
 *
 * Entries are compared with `===` (service ids, or the same Service objects).
 * `displayed` must be `stored` with entries left out and nothing reordered; a
 * list that is not (it changed between the render and the drop) gives null,
 * as do indices out of range and a drop in place. A new list is returned, the
 * input is not changed.
 */
export const moveDisplayedEntry = <T>(
  stored: readonly T[],
  displayed: readonly T[],
  oldIndex: number,
  newIndex: number,
): T[] | null => {
  const inRange = (index: number) =>
    Number.isInteger(index) && index >= 0 && index < displayed.length;
  if (!inRange(oldIndex) || !inRange(newIndex) || oldIndex === newIndex) {
    return null;
  }

  // The position in `stored` of each shown entry, in the order shown
  const slots: number[] = [];
  for (
    let storedIndex = 0;
    storedIndex < stored.length && slots.length < displayed.length;
    storedIndex += 1
  ) {
    if (stored[storedIndex] === displayed[slots.length]) {
      slots.push(storedIndex);
    }
  }
  if (slots.length !== displayed.length) {
    return null;
  }

  // Take the dragged entry out and put it where the target entry was: when it
  // came from above, the target has moved up by one, so that is behind it
  const reordered = [...stored];
  const [dragged] = reordered.splice(slots[oldIndex], 1);
  reordered.splice(slots[newIndex], 0, dragged);
  return reordered;
};
