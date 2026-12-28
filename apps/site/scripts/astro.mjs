import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';

// Startet Astros Befehlszeile mit abgeschalteten Nutzungsdaten. Astro erhebt sie sonst und schickt sie an seinen
// Hersteller; schon vor dem Laden der Konfiguration legt es eine anonyme Kennung im Profil des Rechners an und zeigt
// einen Hinweis. Die Abschaltung steht deshalb hier, bevor Astro überhaupt geladen wird, auf jedem Rechner und ohne
// Einstellung außerhalb des Repos. Alle Skripte der Website rufen Astro nur über diesen Starter auf; Astro läuft im
// selben Prozess und bekommt die Argumente unverändert.

process.env.ASTRO_TELEMETRY_DISABLED = '1';

const require = createRequire(import.meta.url);
const astroBin = join(dirname(require.resolve('astro/package.json')), 'bin', 'astro.mjs');

await import(pathToFileURL(astroBin).href);
