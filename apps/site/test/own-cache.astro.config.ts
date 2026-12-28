import config from '../astro.config.js';

// Die Konfiguration der Website, nur mit einem eigenen Cache-Ordner je Astro-Prozess eines Tests. Ohne ihn teilen sich
// `astro sync` und `astro build` den Ordner `node_modules/.astro/vite-sync`: Beide legen dort einen Zwischenordner an und
// benennen ihn um, und unter Windows scheitert das, wenn der andere Prozess gerade dasselbe tut (EPERM). Gilt auch für
// zwei Testläufe im selben Arbeitsordner. Den Ordner legt der Test an und reicht ihn über die Umgebung herein.
const cacheDir = process.env['FLOVU_SITE_TEST_CACHE_DIR'];
if (cacheDir === undefined || cacheDir === '') {
  throw new Error(
    'FLOVU_SITE_TEST_CACHE_DIR fehlt: Jeder Astro-Prozess eines Tests braucht einen eigenen Cache-Ordner.',
  );
}

export default { ...config, cacheDir };
