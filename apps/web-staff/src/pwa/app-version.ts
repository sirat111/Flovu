// Beim Bauen über Vites `define` gesetzt (`vite.config.ts`); in den Komponententests gibt es keinen Bau.
declare const __FLOVU_APP_VERSION__: string | undefined;

export const APP_VERSION =
  typeof __FLOVU_APP_VERSION__ === 'string' ? __FLOVU_APP_VERSION__ : 'dev';
