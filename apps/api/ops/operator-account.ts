import { assertNoLegacyEnv } from '@fluvo/schemas/legacy-env';
import { flush } from './ops-output.js';
import { operatorAccountPorts, prepareOperatorCommand } from './operator-account-ports.js';
import { describeCommandFailure, runOperatorAccount } from './operator-account-run.js';
import { processTerminal } from './operator-account-terminal.js';

// Alte Einstellungsnamen (FLUVO_…) brechen den Start ab, statt still übergangen zu werden (ADR 0063).
assertNoLegacyEnv(process.env);

// `operator-account <Unterbefehl> --login <Kontoname>` (ADR 0071 Punkt 5 und 7): Konten des Betreiber-Bereichs
// verwalten, nur im laufenden Programm-Container und nur an einem Terminal:
//   docker compose … exec app node --import ./apps/api/demo/enable-ts.mjs apps/api/ops/operator-account.ts create --login <name>
// Lokal: `pnpm operator:account create --login <name>`. Der Ablauf steht in `operator-account-run.ts`.

async function main(): Promise<number> {
  let totpKey: Buffer;
  try {
    totpKey = prepareOperatorCommand(process.env).totpKey;
  } catch (error) {
    // Die Startpruefung nennt nur Feldnamen, nie Werte; ihr Text darf zum Betreiber.
    process.stderr.write(`${error instanceof Error ? error.message : 'Umgebung ungueltig'}\n`);
    return 1;
  }
  try {
    return await runOperatorAccount(
      process.argv.slice(2),
      operatorAccountPorts(totpKey),
      processTerminal(),
    );
  } catch (error) {
    // Nur Fehlerklasse und SQLSTATE bzw. Code des Treibers: Eine Meldung kann Eingaben oder Verbindungsdaten tragen.
    const failure = describeCommandFailure(error);
    process.stderr.write(`${failure.message}\n`);
    return failure.exitCode;
  }
}

const code = await main();
await flush(process.stdout);
await flush(process.stderr);
// Der Betreiber-Pool haelt sonst seine Verbindung offen und der Prozess endete nicht.
process.exit(code);
