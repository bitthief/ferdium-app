/**
 * electron-builder configuration.
 *
 * The static part lives in electron-builder.base.yml; this file adds the
 * values that make up the fork identity, read from src/fork-identity-data.json, so
 * that a rename or a move of the release repository is a change to that JSON
 * file only.
 */
const identity = require('./src/fork-identity-data.json');

/** @type {import('electron-builder').Configuration} */
module.exports = {
  extends: './electron-builder.base.yml',
  appId: identity.appId,
  productName: identity.productName,
  // electron-updater reads this to find the releases of the fork
  publish: {
    provider: 'github',
    owner: identity.repository.owner,
    repo: identity.repository.name,
  },
  protocols: {
    name: identity.productName,
    schemes: [identity.protocolScheme],
  },
  portable: {
    unpackDirName: `${identity.productName}-Unpacked`,
  },
  linux: {
    executableName: identity.executableName,
  },
};
