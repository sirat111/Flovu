import { flush, write } from './ops-output.js';
import { readCustomerFolder } from './read-customer-folder.js';
import { runMeasureMenuNames } from './run-measure-menu-names.js';

// `pnpm voice:measure-menu --dir <Kunden-Ordner>`: zählt die Namen einer Karte im Import-Format (Q5). Läuft auf dem
// Rechner des Betreibers, ohne Datenbank und ohne Umgebungsdatei. Der Ablauf steht in `run-measure-menu-names.ts`; hier
// werden nur die echten Ports eingesetzt.

let code: number;
try {
  code = await runMeasureMenuNames(
    process.argv.slice(2),
    { readFolder: readCustomerFolder },
    { out: write(process.stdout), err: write(process.stderr) },
  );
} catch (error) {
  // Nur die Art des Fehlers: Ein Text des Dateisystems kann den Ordnerpfad tragen.
  process.stderr.write(
    `Abbruch: unerwarteter Fehler (${error instanceof Error ? error.name : 'unbekannt'}).\n`,
  );
  code = 1;
}
await flush(process.stdout);
await flush(process.stderr);
process.exitCode = code;
