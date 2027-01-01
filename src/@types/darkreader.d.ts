/// <reference types="darkreader" />

// The package's types only name its main file, which can't be loaded with require since 4.9.117.
declare module 'darkreader/darkreader.mjs' {
  export = DarkReader;
}
