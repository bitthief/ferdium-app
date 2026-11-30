import { DEFAULT_IS_TODO_FEATURE_ENABLED_BY_USER } from '../../config';

interface TodosSettings {
  isFeatureEnabledByUser?: boolean;
  isTodosPanelVisible?: boolean;
}

/**
 * What the first starts write into the todos settings: the feature's default
 * when it was never set, the panel hidden on the first start and shown on the
 * second. Only the values that differ from `settings` are returned, null when
 * nothing does: the settings are rewritten as a new object on every write, so
 * a write of what is already there would wake every reader of them again.
 */
export const firstLaunchTodosSettings = (
  settings: TodosSettings,
  appStarts?: number,
): TodosSettings | null => {
  const changes: TodosSettings = {};

  if (settings.isFeatureEnabledByUser === undefined) {
    changes.isFeatureEnabledByUser = DEFAULT_IS_TODO_FEATURE_ENABLED_BY_USER;
  }

  // Hide todos layer on first app start but show on second
  let isTodosPanelVisible: boolean | undefined;
  if (appStarts !== undefined && appStarts <= 1) {
    isTodosPanelVisible = false;
  } else if (appStarts !== undefined && appStarts <= 2) {
    isTodosPanelVisible = true;
  }
  if (
    isTodosPanelVisible !== undefined &&
    settings.isTodosPanelVisible !== isTodosPanelVisible
  ) {
    changes.isTodosPanelVisible = isTodosPanelVisible;
  }

  return Object.keys(changes).length > 0 ? changes : null;
};
