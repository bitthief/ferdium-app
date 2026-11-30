import { makeObservable, observable } from 'mobx';

import { normalizeWorkspaceServices } from '../keepLoaded';

export default class Workspace {
  id = null;

  @observable name = null;

  @observable order = null;

  @observable services: string[] = [];

  @observable userId = null;

  constructor(data) {
    if (!data.id) {
      throw new Error('Workspace requires Id');
    }

    makeObservable(this);

    this.id = data.id;
    this.name = data.name;
    this.order = data.order;

    // The "keep loaded" marker is kept at most once in the list: on a save it
    // follows the form's toggle, on a load further copies stored by earlier
    // saves are dropped (the stored list heals at the next save)
    const services = normalizeWorkspaceServices(
      data.services,
      data.saving ? Boolean(data.keepLoaded) : undefined,
    );

    // @ts-expect-error Property 'replace' does not exist on type 'never[]'.
    this.services.replace(services);

    this.userId = data.userId;
  }
}
