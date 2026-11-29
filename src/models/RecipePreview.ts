import { localRecipeIconUrl } from '../helpers/bundled-recipes-helpers';

export interface IRecipePreview {
  id: string;
  name: string;
  icon: string;
  featured: boolean;
  aliases: string[];
  isDevRecipe?: boolean;
  icons?: {
    svg: string;
  };
}

export default class RecipePreview {
  id: string = '';

  name: string = '';

  icon: string = '';

  featured: boolean = false;

  aliases: string[] = [];

  isDevRecipe?: boolean;

  icons?: {
    svg: string;
  };

  constructor(data: IRecipePreview) {
    if (!data) {
      throw new Error('RecipePreview config not valid');
    }

    if (!data.id) {
      throw new Error(`RecipePreview '${data.name}' requires Id`);
    }

    Object.assign(this, data);

    // Show the icon bundled with the app instead of loading it from a CDN
    if (this.icons?.svg) {
      this.icons = { svg: localRecipeIconUrl(this.icons.svg) };
    }
  }
}
