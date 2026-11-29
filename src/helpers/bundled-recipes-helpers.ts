/**
 * The recipe catalogue bundled with the app (the `recipes` submodule, packaged
 * into `recipes/all.json`, `recipes/<id>.tar.gz` and `recipes/icons/<id>/icon.svg`).
 *
 * The internal server lists, searches and serves recipes from this copy only,
 * and recipe icons are shown from it, so no recipe data is fetched from the
 * network.
 */
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { pathExistsSync, readJsonSync } from 'fs-extra';
import { asarRecipesPath } from './asar-helpers';

export interface BundledRecipe {
  id: string;
  name: string;
  version?: string;
  featured?: boolean;
  aliases?: string[];
  icons?: {
    svg: string;
  };
}

// Icon URLs written by the recipes packaging script point at a CDN copy of the
// recipes repository: https://cdn.jsdelivr.net/gh/<owner>/<repo>@<ref>/recipes/<id>/icon.svg
const REMOTE_RECIPE_ICON =
  /^https:\/\/cdn\.jsdelivr\.net\/gh\/[^/]+\/[^/]+@[^/]+\/recipes\/([\w.-]+)\/icon\.svg$/;

export const loadBundledRecipes = (
  file: string = asarRecipesPath('all.json'),
): BundledRecipe[] => {
  try {
    const list = readJsonSync(file);
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
};

export const searchBundledRecipes = (
  recipes: BundledRecipe[],
  needle: string,
): BundledRecipe[] => {
  const term = needle.trim().toLowerCase();
  if (term === '') {
    return [];
  }
  return recipes.filter(
    recipe =>
      recipe.name?.toLowerCase().includes(term) ||
      recipe.id?.toLowerCase().includes(term) ||
      recipe.aliases?.some(alias => alias.toLowerCase().includes(term)),
  );
};

export const featuredBundledRecipes = (
  recipes: BundledRecipe[],
): BundledRecipe[] => recipes.filter(recipe => recipe.featured === true);

/**
 * The file URL of a recipe's bundled icon, or null when the build has none.
 */
export const bundledRecipeIconUrl = (
  recipeId: string,
  iconsDirectory: string = asarRecipesPath('icons'),
): string | null => {
  if (!/^[\w.-]+$/.test(recipeId) || /^\.+$/.test(recipeId)) {
    return null;
  }
  const file = join(iconsDirectory, recipeId, 'icon.svg');
  return pathExistsSync(file) ? pathToFileURL(file).href : null;
};

// Shown for a recipe whose build has no bundled icon, so that no icon is ever
// fetched from the CDN: a plain grey rounded square.
export const PLACEHOLDER_RECIPE_ICON =
  'data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%2064%2064%22%3E%3Crect%20width%3D%2264%22%20height%3D%2264%22%20rx%3D%2212%22%20fill%3D%22%239e9e9e%22%2F%3E%3C%2Fsvg%3E';

/**
 * Replaces a CDN recipe icon URL with the bundled icon, or with a placeholder
 * when the build has none; any other URL is returned unchanged.
 */
export const localRecipeIconUrl = (
  url: string,
  iconsDirectory?: string,
): string => {
  const match = REMOTE_RECIPE_ICON.exec(url ?? '');
  if (!match) {
    return url;
  }
  return (
    bundledRecipeIconUrl(match[1], iconsDirectory) ?? PLACEHOLDER_RECIPE_ICON
  );
};
