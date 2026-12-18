import { randomBytes } from 'node:crypto';
import { totpCodeAt, totpStepAt } from '@fluvo/core/operator-auth';
import { pgError } from '@fluvo/db';
import { assertOperatorDatabaseEnv } from '@fluvo/db/operator';
import { operatorAccountPorts } from '../ops/operator-account-ports.js';
import { checkDemoDatabase, DEMO_DATABASE_MESSAGES } from './demo-database-guard.js';
import type { DemoUi } from './demo-fixtures.js';

// Gemeinsames der Vorfuehr-Abschnitte des Betreiber-Bereichs. Die Ausgabe zeigt nie eine Fehlermeldung der Datenbank, nur
// „abgewiesen“.

// SQLSTATE: fehlendes Recht (42501) und verletzte Pruefregel (23514).
export const NO_RIGHT = '42501';
export const CHECK_VIOLATED = '23514';

type Outcome = { readonly refused: true } | { readonly refused: false; readonly shown: string };

// Laeuft der Abschnitt hier? Ohne Betreiber-Umgebung wird er uebersprungen; gegen eine Datenbank ausserhalb dieses
// Rechners ist er ein Fehler, denn er legt Daten an.
export function operatorDemoReady(ui: DemoUi, title: string): boolean {
  try {
    assertOperatorDatabaseEnv(process.env);
  } catch (error) {
    // Die Pruefung nennt nur Feldnamen, nie Werte; ihre Meldung darf auf den Bildschirm.
    const reason = error instanceof Error ? error.message : 'Datenbank-Umgebung ungueltig.';
    ui.print(
      `\n${title} übersprungen: ${reason} (pnpm demo:betreiber:throwaway setzt die Umgebung).`,
    );
    return false;
  }
  const guard = checkDemoDatabase(process.env);
  if (guard.ok) return true;
  ui.print(`\n${DEMO_DATABASE_MESSAGES[guard.reason]}`);
  ui.check(false, `${title} nur gegen eine Datenbank auf diesem Rechner`);
  return false;
}

// Eine Zeile mit erwartetem und tatsaechlichem Ergebnis; bei Abweichung steht das Erwartete dahinter.
export function expectValue(ui: DemoUi, label: string, expected: string, actual: string): void {
  ui.check(
    actual === expected,
    actual === expected ? `${label}: ${actual}` : `${label}: ${actual} (erwartet: ${expected})`,
  );
}

// Fuehrt einen Versuch aus, der scheitern soll. Gezeigt wird nur „abgewiesen“ oder was stattdessen geschah — die
// Fehlerklasse oder der SQLSTATE, nie die Meldung, die Werte tragen kann.
async function attempt(
  run: () => Promise<unknown>,
  isRefusal: (error: unknown) => boolean,
): Promise<Outcome> {
  try {
    await run();
    return { refused: false, shown: 'ausgeführt' };
  } catch (error) {
    if (isRefusal(error)) return { refused: true };
    const code = pgError(error).code;
    return {
      refused: false,
      shown: `anderer Fehler (${code ?? (error instanceof Error ? error.name : 'unbekannt')})`,
    };
  }
}

export async function expectRefused(
  ui: DemoUi,
  label: string,
  run: () => Promise<unknown>,
  isRefusal: (error: unknown) => boolean,
): Promise<void> {
  const outcome = await attempt(run, isRefusal);
  ui.check(
    outcome.refused,
    outcome.refused
      ? `${label} → abgewiesen`
      : `${label} → ${outcome.shown} (erwartet: abgewiesen)`,
  );
}

export const bySqlState =
  (code: string) =>
  (error: unknown): boolean =>
    pgError(error).code === code;

// Ein erfundenes Konto fuer Protokoll-Eintraege, ueber denselben Kern-Befehl wie `operator-account create`. Name, Passwort
// und Schluessel gelten nur in diesem Lauf.
export async function createDemoOperatorAccount(label: string): Promise<string | undefined> {
  const secret = randomBytes(20);
  const result = await operatorAccountPorts(randomBytes(32)).create({
    login: `op.${label}.${randomBytes(3).toString('hex')}`,
    password: `erfundenes Betreiber Passwort ${randomBytes(4).toString('hex')}`,
    secret,
    code: totpCodeAt(secret, totpStepAt(new Date())),
  });
  return result.ok ? result.accountId : undefined;
}
