import { KEEP_WS_LOADED_USID } from '../../config';

/**
 * A workspace's list of service ids with the "keep loaded" marker
 * (KEEP_WS_LOADED_USID) in it at most once. The real service ids and their
 * order are left as they are; a new list is returned, the input is not changed.
 *
 * `keepLoaded` undefined (a workspace read from the server): the marker stays
 * where it first appears and every further copy is dropped, which heals lists
 * that earlier saves stored it in several times. `keepLoaded` true or false (a
 * workspace being saved from the form, whose list may already hold the
 * marker): every copy is dropped and one is added at the end when it is true.
 */
export const normalizeWorkspaceServices = (
  services: readonly string[] | null | undefined,
  keepLoaded?: boolean,
): string[] => {
  const list = services == null ? [] : [...services];

  if (keepLoaded === undefined) {
    let seen = false;
    return list.filter(id => {
      if (id !== KEEP_WS_LOADED_USID) {
        return true;
      }
      if (seen) {
        return false;
      }
      seen = true;
      return true;
    });
  }

  const withoutMarker = list.filter(id => id !== KEEP_WS_LOADED_USID);
  return keepLoaded ? [...withoutMarker, KEEP_WS_LOADED_USID] : withoutMarker;
};
