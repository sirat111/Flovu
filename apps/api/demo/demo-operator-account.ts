import { assertNoLegacyEnv } from '@fluvo/schemas/legacy-env';
import { z } from 'zod';
import { flush } from '../ops/ops-output.js';
import { assertDemoDatabase } from './demo-database-guard.js';
import { ensureDemoCustomers } from './demo-operator-customers.js';
import {
  createFixedOperatorAccount,
  disableFixedOperatorAccount,
} from './demo-operator-fixture.js';

// Legt fuer die Browser-Tests ein Betreiber-Konto an oder schaltet es nach dem Testfall wieder ab (siehe
// `demo-operator-fixture.ts`) und sorgt fuer erfundene Kunden im Verzeichnis (`demo-operator-customers.ts`). Die Angaben kommen als JSON ueber stdin, nie ueber die Befehlszeile: Die ist fuer
// andere Prozesse sichtbar. Ausgegeben wird nur der Abschnitt, mit dem das Konto angelegt wurde. Nur gegen eine
// Datenbank auf diesem Rechner und nie im Produktions-Image.

assertNoLegacyEnv(process.env);
assertDemoDatabase(process.env);

const InputSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('create'),
    login: z.string(),
    password: z.string(),
    // Geheimnis der Authenticator-App als Hex, 20 Byte.
    secretHex: z.string().regex(/^[0-9a-f]{40}$/),
  }),
  z.object({ action: z.literal('disable'), login: z.string() }),
  z.object({ action: z.literal('customers') }),
]);

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function main(): Promise<number> {
  const input: unknown = JSON.parse(await readStdin());
  const parsed = InputSchema.safeParse(input);
  if (!parsed.success) {
    process.stderr.write(
      'Eingabe ungueltig (erwartet: action create mit login, password, secretHex, action disable mit login oder action customers).\n',
    );
    return 2;
  }
  if (parsed.data.action === 'customers') {
    const customers = await ensureDemoCustomers(process.env);
    if (!customers.ok) {
      process.stderr.write(`Kunden nicht angelegt: ${customers.reason}\n`);
      return 1;
    }
    return 0;
  }
  if (parsed.data.action === 'disable') {
    const disabled = await disableFixedOperatorAccount(parsed.data.login, process.env);
    if (!disabled.ok) {
      process.stderr.write(`Konto nicht abgeschaltet: ${disabled.reason}\n`);
      return 1;
    }
    return 0;
  }
  const result = await createFixedOperatorAccount(
    {
      login: parsed.data.login,
      password: parsed.data.password,
      secret: Buffer.from(parsed.data.secretHex, 'hex'),
    },
    process.env,
  );
  if (!result.ok) {
    process.stderr.write(`Konto nicht angelegt: ${result.reason}\n`);
    return 1;
  }
  process.stdout.write(`${JSON.stringify({ step: result.step })}\n`);
  return 0;
}

let code: number;
try {
  code = await main();
} catch (error) {
  // Nur die Fehlerklasse: Eine Meldung kann Eingaben oder Verbindungsdaten tragen.
  process.stderr.write(
    `Unerwarteter Fehler (${error instanceof Error ? error.name : 'unbekannt'}).\n`,
  );
  code = 1;
}
await flush(process.stdout);
await flush(process.stderr);
// Der Betreiber-Pool haelt sonst seine Verbindung offen und der Prozess endete nicht.
process.exit(code);
