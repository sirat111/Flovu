import {
  assertLocalTestDatabase,
  connectOrFail,
  newMigratorClient,
  resetDatabase,
} from '@fluvo/db/testing';
import type { DemoUi, Migrator } from './demo-fixtures.js';

// Einzelner Abschnitt der Vorfuehrung ohne Umgebungsdatei: Die Datenbank kommt aus der Umgebung des Aufrufs —
// gedacht fuer die `…:throwaway`-Skripte, die eine Wegwerf-Datenbank starten und danach entfernen. Die Datenbank wird
// zu Beginn zurueckgesetzt (gleicher Loesch-Schutz wie die Tests). Abweichung → Kreuz und Exit-Code 1. Die Sperre
// gegen alte Einstellungsnamen (ADR 0063) ruft jeder Einstiegspunkt selbst auf.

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

async function run(
  title: string,
  section: (migrator: Migrator, ui: DemoUi) => Promise<void>,
): Promise<void> {
  assertLocalTestDatabase(process.env);
  const migrator = await connectOrFail(newMigratorClient());
  try {
    print(`flovu — Vorführung: ${title}`);
    print('='.repeat(78));
    await resetDatabase(migrator);
    print('\nDatenbank zurückgesetzt, alle Migrationen frisch angewendet.');
    await section(migrator, ui);
    print(`\n${'='.repeat(78)}\nAlle Schritte wie erwartet.`);
  } finally {
    await migrator.end().catch((error: unknown) => {
      print(
        `   Hinweis: Datenbankverbindung ließ sich nicht sauber schließen (${error instanceof Error ? error.name : 'unbekannt'})`,
      );
    });
  }
}

/** Startet einen Abschnitt allein; ein Fehler setzt Exit-Code 1 und nennt nur die Meldung. */
export function runStandaloneDemo(
  title: string,
  section: (migrator: Migrator, ui: DemoUi) => Promise<void>,
): void {
  run(title, section).catch((error: unknown) => {
    print(`\n[FEHLER] ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  });
}
