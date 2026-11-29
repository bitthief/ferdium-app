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

/**
 * Replaces a CDN recipe icon URL with the bundled icon when the build has it;
 * any other URL is returned unchanged.
 */
export const localRecipeIconUrl = (
  url: string,
  iconsDirectory?: string,
): string => {
  const match = REMOTE_RECIPE_ICON.exec(url ?? '');
  if (!match) {
    return url;
  }
  return bundledRecipeIconUrl(match[1], iconsDirectory) ?? url;
};
