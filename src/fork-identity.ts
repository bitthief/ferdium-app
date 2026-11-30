/**
 * The identity of this fork, in one place.
 *
 * The values live in `fork-identity-data.json` next to this file so that the build
 * scripts (`esbuild.mjs`, `electron-builder.js`) can read them without
 * TypeScript. Renaming the app or moving its releases to another repository
 * is a change to that JSON file only.
 *
 * Internal identifiers stay as they are on purpose: `window.ferdium`, the
 * recipe API, `FERDIUM_APPDATA_DIR` and the D-Bus names are part of the
 * interface recipes and users rely on.
 */
import identity from './fork-identity-data.json';

export const PRODUCT_NAME: string = identity.productName;
export const APP_ID: string = identity.appId;
export const PROTOCOL_SCHEME: string = identity.protocolScheme;
export const DESKTOP_NAME: string = identity.desktopName;
export const MAINTAINER: string = identity.maintainer;

// GitHub repository that publishes the releases and their notes
export const GITHUB_OWNER: string = identity.repository.owner;
export const GITHUB_REPO: string = identity.repository.name;
export const REPOSITORY_URL = `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}`;
export const HOMEPAGE_URL = REPOSITORY_URL;
export const ISSUES_URL = `${REPOSITORY_URL}/issues`;
export const LICENSE_URL = `${REPOSITORY_URL}/blob/HEAD/LICENSE.md`;

// Recipes repository (the `recipes` submodule)
export const RECIPES_REPOSITORY_URL = `https://github.com/${identity.recipesRepository.owner}/${identity.recipesRepository.name}`;
export const RECIPES_DEV_DOCS_URL = `${RECIPES_REPOSITORY_URL}/blob/HEAD/docs/integration.md`;

// Update checks of the app itself (the release feed of the repository above).
// Off: the app never asks the feed and shows no update controls; a new version
// is installed from outside the app. Only `true` in fork-identity-data.json
// switches them on.
export const UPDATE_CHECKS_ENABLED: boolean =
  (identity as { updateChecks?: boolean }).updateChecks === true;

// The project this fork is based on, credited in the about section
export const UPSTREAM_NAME: string = identity.upstream.name;
export const UPSTREAM_URL: string = identity.upstream.url;
