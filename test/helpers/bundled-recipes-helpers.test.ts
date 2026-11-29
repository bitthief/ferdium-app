import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  mkdtempSync,
  outputFileSync,
  outputJsonSync,
  removeSync,
} from 'fs-extra';
import {
  type BundledRecipe,
  bundledRecipeIconUrl,
  featuredBundledRecipes,
  loadBundledRecipes,
  localRecipeIconUrl,
  PLACEHOLDER_RECIPE_ICON,
  searchBundledRecipes,
} from '../../src/helpers/bundled-recipes-helpers';

const cdnIcon = (id: string) =>
  `https://cdn.jsdelivr.net/gh/ferdium/ferdium-recipes@main/recipes/${id}/icon.svg`;

const fixture: BundledRecipe[] = [
  {
    id: 'slack',
    name: 'Slack',
    version: '1.0.0',
    featured: true,
    aliases: [],
    icons: { svg: cdnIcon('slack') },
  },
  {
    id: 'whatsapp',
    name: 'WhatsApp',
    version: '1.0.0',
    featured: true,
    aliases: ['wa'],
    icons: { svg: cdnIcon('whatsapp') },
  },
  {
    id: 'proton-mail',
    name: 'Proton Mail',
    version: '1.0.0',
    featured: false,
    aliases: ['ProtonMail'],
    icons: { svg: cdnIcon('proton-mail') },
  },
];

describe('bundled recipes', () => {
  let directory: string;
  let icons: string;

  beforeAll(() => {
    directory = mkdtempSync(join(tmpdir(), 'bundled-recipes-'));
    icons = join(directory, 'icons');
    outputJsonSync(join(directory, 'all.json'), fixture);
    outputFileSync(join(directory, 'icons', 'slack', 'icon.svg'), '<svg/>');
  });

  afterAll(() => {
    removeSync(directory);
  });

  describe('loadBundledRecipes', () => {
    it('reads the bundled catalogue', () => {
      expect(loadBundledRecipes(join(directory, 'all.json'))).toEqual(fixture);
    });

    it('returns an empty list when the catalogue is missing', () => {
      expect(loadBundledRecipes(join(directory, 'missing.json'))).toEqual([]);
    });

    it('returns an empty list when the catalogue is not a list', () => {
      const file = join(directory, 'object.json');
      outputJsonSync(file, { id: 'slack' });
      expect(loadBundledRecipes(file)).toEqual([]);
    });
  });

  describe('searchBundledRecipes', () => {
    it('matches the name, case-insensitively', () => {
      expect(
        searchBundledRecipes(fixture, 'whats').map(recipe => recipe.id),
      ).toEqual(['whatsapp']);
    });

    it('matches the id', () => {
      expect(
        searchBundledRecipes(fixture, 'proton-').map(recipe => recipe.id),
      ).toEqual(['proton-mail']);
    });

    it('matches an alias', () => {
      expect(
        searchBundledRecipes(fixture, 'protonmail').map(recipe => recipe.id),
      ).toEqual(['proton-mail']);
    });

    it('returns nothing for an empty needle', () => {
      expect(searchBundledRecipes(fixture, '  ')).toEqual([]);
    });
  });

  describe('featuredBundledRecipes', () => {
    it('returns only the featured recipes', () => {
      expect(featuredBundledRecipes(fixture).map(recipe => recipe.id)).toEqual([
        'slack',
        'whatsapp',
      ]);
    });
  });

  describe('icons', () => {
    it('gives the file URL of a bundled icon', () => {
      expect(bundledRecipeIconUrl('slack', icons)).toEqual(
        pathToFileURL(join(icons, 'slack', 'icon.svg')).href,
      );
    });

    it('gives null for a recipe without a bundled icon', () => {
      expect(bundledRecipeIconUrl('whatsapp', icons)).toBeNull();
    });

    it('refuses ids that could leave the icons directory', () => {
      expect(bundledRecipeIconUrl('..', icons)).toBeNull();
      expect(bundledRecipeIconUrl('../slack', icons)).toBeNull();
    });

    it('replaces a CDN icon URL with the bundled icon', () => {
      expect(localRecipeIconUrl(cdnIcon('slack'), icons)).toEqual(
        pathToFileURL(join(icons, 'slack', 'icon.svg')).href,
      );
    });

    it('shows a placeholder when the build has no bundled icon', () => {
      expect(localRecipeIconUrl(cdnIcon('whatsapp'), icons)).toEqual(
        PLACEHOLDER_RECIPE_ICON,
      );
    });

    it('keeps any other URL unchanged', () => {
      const url = 'https://example.com/icon.png';
      expect(localRecipeIconUrl(url, icons)).toEqual(url);
    });
  });
});
