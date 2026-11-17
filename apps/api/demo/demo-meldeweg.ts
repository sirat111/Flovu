import {
  assertLocalTestDatabase,
  connectOrFail,
  newMigratorClient,
  resetDatabase,
} from '@fluvo/db/testing';
import { demoErrorReport } from './demo-error-report.js';
import type { DemoUi } from './demo-fixtures.js';
import { assertNoLegacyEnv } from '@fluvo/schemas/legacy-env';

// Alte Einstellungsnamen (FLUVO_…) brechen den Start ab, statt still übergangen zu werden (ADR 0063).
assertNoLegacyEnv(process.env);

// Nur der Abschnitt „Fehler-Meldeweg“ der Vorfuehrung (ADR 0060), ohne Umgebungsdatei: Die Datenbank kommt
// aus der Umgebung des Aufrufs — gedacht fuer `pnpm demo:meldeweg:throwaway`, das eine Wegwerf-Datenbank
// startet und danach entfernt. Die Datenbank wird zu Beginn zurueckgesetzt (gleicher Loesch-Schutz wie die
// Tests). Abweichung → Kreuz und Exit-Code 1.

const print = (text: string): void => {
  process.stdout.write(`${text}\n`);
};

class UnexpectedStep extends Error {}

const ui: DemoUi = {
  print,
  heading: (step, title, explanation) => {
    print(`\n${'-'.repeat(78)}\n${step}) ${title}\n   ${explanation}`);
  },
  check: (ok, label) => {
    print(`   ${ok ? '✓' : '✗'} ${label}`);
    if (!ok) throw new UnexpectedStep(`Prüfung „${label}" fehlgeschlagen`);
  },
  expectStatus: async (label, expected, request) => {
    const res = await request();
    const ok = res.statusCode === expected;
    print(
      `   ${ok ? '✓' : '✗'} ${label} → HTTP ${res.statusCode}${ok ? '' : ` (erwartet ${expected})`}`,
    );
    if (!ok) throw new UnexpectedStep(`Schritt „${label}" lieferte ${res.statusCode}`);
    return res;
  },
};

async function main(): Promise<void> {
  assertLocalTestDatabase(process.env);
  const migrator = await connectOrFail(newMigratorClient());
  try {
    print('fluvo — Vorführung: Fehler im Betrieb sichtbar machen');
    print('='.repeat(78));
    await resetDatabase(migrator);
    print('\nDatenbank zurückgesetzt, alle Migrationen frisch angewendet.');
    await demoErrorReport(migrator, ui);
    print(`\n${'='.repeat(78)}\nAlle Schritte wie erwartet.`);
  } finally {
    await migrator.end().catch((error: unknown) => {
      print(
        `   Hinweis: Datenbankverbindung ließ sich nicht sauber schließen (${error instanceof Error ? error.name : 'unbekannt'})`,
      );
    });
  }
}

main().catch((error: unknown) => {
  print(`\n[FEHLER] ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
