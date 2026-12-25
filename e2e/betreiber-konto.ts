import { execFileSync } from 'node:child_process';
import { createHmac, randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { test } from '@playwright/test';
import {
  ENV_SOURCE_FLAG,
  ENV_SOURCE_FLAG_VALUE,
} from '../packages/db/test/helpers/test-env-source.js';
// Zod aus dem Schemas-Paket: Die Wurzel des Repos hat Zod nicht als eigene Abhängigkeit.
import { z } from '../packages/schemas/src/zod.js';

// Betreiber-Konten für die Browser-Tests. Name, Passwort und Geheimnis entstehen je Konto frisch und erkennbar
// unecht; sie gehen über stdin an das Hilfsskript, nie über die Befehlszeile, und werden nie ausgegeben. Ein Code gilt
// je Konto nur einmal, und ohne Warten gibt es je Konto zwei; darum bekommt jede Anmeldung ihr eigenes Konto.

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const fromEnvironment = process.env[ENV_SOURCE_FLAG] === ENV_SOURCE_FLAG_VALUE;

const STEP_SECONDS = 30;

export interface OperatorAccount {
  readonly login: string;
  readonly password: string;
  // Der nächste noch nicht verbrauchte Code; jede Anmeldung und jede erneute Abfrage braucht ihn genau einmal.
  readonly code: () => string;
  // Ein Code, der zu keinem Abschnitt in der Nähe gehört.
  readonly wrongCode: () => string;
}

// Unabhängig vom Kern nachgerechnet (RFC 6238, HMAC-SHA1, 6 Ziffern, 30 s): Der Test soll nicht dieselbe Funktion
// benutzen, die der Server prüft.
function totpCode(secret: Buffer, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac('sha1', secret).update(counter).digest();
  const offset = (mac[mac.length - 1] ?? 0) & 0x0f;
  const binary = mac.readUInt32BE(offset) & 0x7fffffff;
  return String(binary % 1_000_000).padStart(6, '0');
}

const currentStep = (): number => Math.floor(Date.now() / 1000 / STEP_SECONDS);

function stepFrom(text: string): number {
  const parsed: unknown = JSON.parse(text);
  const step: unknown =
    typeof parsed === 'object' && parsed !== null ? Reflect.get(parsed, 'step') : undefined;
  if (typeof step !== 'number' || !Number.isInteger(step)) {
    throw new Error('Hilfsskript lieferte keinen Abschnitt.');
  }
  return step;
}

// Das Hilfsskript mit seiner Sperre gegen echte Datenbanken; Eingabe nur über stdin.
function runAccountScript(input: Readonly<Record<string, string>>): string {
  return execFileSync(
    process.execPath,
    [
      ...(fromEnvironment ? [] : ['--env-file=.env']),
      '--import',
      './apps/api/demo/enable-ts.mjs',
      'apps/api/demo/demo-operator-account.ts',
    ],
    {
      cwd: repoRoot,
      input: JSON.stringify(input),
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'inherit'],
    },
  );
}

// Konten des laufenden Falls; nach jedem Fall über den Kern-Befehl abgeschaltet, damit keins mit bekanntem Passwort
// in einer Datenbank mit Umgebungsdatei liegen bleibt. Der Haken gilt für jede Spec-Datei, die diese Hilfe lädt.
const createdLogins: string[] = [];

test.afterEach(() => {
  for (const login of createdLogins.splice(0)) runAccountScript({ action: 'disable', login });
});

// Erfundene Kunden im Verzeichnis; die Testdaten bringen keine mit. Ein zweiter Aufruf legt nichts doppelt an.
export function ensureDemoCustomers(): void {
  runAccountScript({ action: 'customers' });
}

export function createOperatorAccount(): OperatorAccount {
  const login = `op.test-${randomBytes(6).toString('hex')}`;
  const password = `erfundenes Testpasswort ${randomBytes(12).toString('hex')}`;
  const secret = randomBytes(20);
  const output = runAccountScript({
    action: 'create',
    login,
    password,
    secretHex: secret.toString('hex'),
  });
  createdLogins.push(login);
  const createdStep = stepFrom(output);
  // Beim Anlegen ist der Abschnitt `createdStep` verbraucht, der vorige. Der Server nimmt einen Abschnitt Spielraum je
  // Richtung: Der aktuelle und der nächste gelten also sofort, ohne auf die Uhr zu warten.
  let lastUsed = createdStep;
  return {
    login,
    password,
    code: () => {
      const step = Math.max(lastUsed + 1, currentStep());
      if (step > currentStep() + 1) {
        throw new Error(
          'Kein frischer Code ohne Warten: dieses Konto ist für weitere Anmeldungen verbraucht.',
        );
      }
      lastUsed = step;
      return totpCode(secret, step);
    },
    wrongCode: () => {
      const near = [-3, -2, -1, 0, 1, 2, 3].map((n) => totpCode(secret, currentStep() + n));
      const wrong = [
        '000000',
        '111111',
        '222222',
        '333333',
        '444444',
        '555555',
        '666666',
        '777777',
      ];
      return wrong.find((code) => !near.includes(code)) ?? '888888';
    },
  };
}

// Das zweite Hilfsskript (`betreiber-daten.ts`) mit derselben Sperre und demselben Weg über stdin.
function runDataScript(input: Readonly<Record<string, string>>): string {
  return execFileSync(
    process.execPath,
    [
      ...(fromEnvironment ? [] : ['--env-file=.env']),
      '--import',
      './apps/api/demo/enable-ts.mjs',
      'e2e/betreiber-daten.ts',
    ],
    {
      cwd: repoRoot,
      input: JSON.stringify(input),
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'inherit'],
    },
  );
}

// Was das Hilfsskript ausgibt; jede andere Form bricht den Test mit einer Meldung ab.
const EnrolOutputSchema = z.object({ tenantId: z.string() });

const AccessAuditOutputSchema = z.object({
  entries: z.array(z.object({ action: z.string(), customer: z.string() })),
});

export type AccessAuditEntry = z.infer<typeof AccessAuditOutputSchema>['entries'][number];

function parseScriptOutput<T>(schema: z.ZodType<T>, output: string, what: string): T {
  const parsed = schema.safeParse(JSON.parse(output));
  if (!parsed.success) throw new Error(`Hilfsskript lieferte ${what}.`);
  return parsed.data;
}

// Macht das Restaurant der Testdaten (mit Bestellungen) im Betreiber-Bereich betretbar; gibt seine Kennung zurück.
export function enrolSeedRestaurant(): string {
  const output = runDataScript({ action: 'enrol' });
  return parseScriptOutput(EnrolOutputSchema, output, 'keine Kennung').tenantId;
}

// Anfrage, Beginn und Ende der Zugriffe dieses Kontos im Betreiber-Protokoll, in ihrer Reihenfolge.
export function accessAuditOf(login: string): readonly AccessAuditEntry[] {
  const output = runDataScript({ action: 'audit', login });
  return parseScriptOutput(AccessAuditOutputSchema, output, 'kein Protokoll').entries;
}
