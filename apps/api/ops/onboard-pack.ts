import { flush, write } from './ops-process.js';
import { readCustomerFolder } from './read-customer-folder.js';
import { runOnboardPack } from './run-onboard-pack.js';

// `pnpm onboard:pack --dir <Kunden-Ordner>`: schreibt den Kunden-Ordner als eine Zeile auf stdout, die
// `onboard.ts --stdin` im Betreiber-Container liest, dort über node gestartet, ohne pnpm (ADR 0057; Aufruf siehe
// docs/entwicklung.md). Läuft auf dem Rechner des Betreibers, ohne
// Datenbank und ohne Umgebungsdatei. Der Ablauf steht in `run-onboard-pack.ts`; hier werden nur die echten Ports
// eingesetzt.

// Endet ssh früh, scheitert das Schreiben der Zeile (EPIPE). Ohne Zuhörer endete der Prozess an einer unbehandelten
// Ausnahme; so wird der Fehler festgehalten und unten gemeldet.
let stdoutFailure: Error | undefined;
process.stdout.on('error', (error) => {
  stdoutFailure ??= error;
});

let code: number;
try {
  code = await runOnboardPack(
    process.argv.slice(2),
    { readFolder: readCustomerFolder, stdoutIsInteractive: () => process.stdout.isTTY === true },
    { out: write(process.stdout), err: write(process.stderr) },
  );
} catch (error) {
  // Nur die Art des Fehlers: Ein Text des Dateisystems kann den Ordnerpfad tragen.
  process.stderr.write(
    `Abbruch: unerwarteter Fehler (${error instanceof Error ? error.name : 'unbekannt'}).\n`,
  );
  code = 1;
}
const lost = (await flush(process.stdout)) ?? stdoutFailure;
if (lost !== undefined) {
  // Nur der Fehlercode: Die Zeile selbst trägt Kundendaten.
  const reason = 'code' in lost && typeof lost.code === 'string' ? lost.code : lost.name;
  process.stderr.write(
    `Abbruch: Die Zeile kam nicht vollständig auf stdout an (${reason}). Neu packen und erneut übergeben.\n`,
  );
  code = 1;
}
await flush(process.stderr);
process.exitCode = code;
