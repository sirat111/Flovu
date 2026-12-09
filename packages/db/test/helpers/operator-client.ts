import { Client } from 'pg';
import { z } from 'zod';
import { connectOrFail } from './db-clients.js';

// Verbindung als Rolle des Betreiber-Bereichs (ADR 0069 A), fuer die Tests von packages/db, die pruefen, was sie
// darf und was nicht. Bewusst nicht in `index.ts`: Was dort steht, geht als `@fluvo/db/testing` an Tests und die
// Vorfuehrung anderer Pakete hinaus, und eine Anmeldung als fluvo_operator gehoert nur hierher. Keine Standardwerte
// und kein Rueckfall auf andere Zugangsdaten: Fehlt etwas, scheitert der Test laut und nennt nur Namen.
const OperatorTestEnvSchema = z.object({
  PGHOST: z.string().min(1),
  PGPORT: z.coerce.number().int().positive(),
  PGDATABASE: z.string().min(1),
  FLOVU_OPERATOR_USER: z.literal('fluvo_operator'),
  FLOVU_OPERATOR_PASSWORD: z.string().min(1),
});

const CONNECT_TIMEOUT_MS = 2000;

export function newOperatorClient(): Client {
  const parsed = OperatorTestEnvSchema.safeParse(process.env);
  if (!parsed.success) {
    const names = [...new Set(parsed.error.issues.map((issue) => issue.path.join('.')))];
    throw new Error(
      `Test-Umgebung der Betreiber-Rolle fehlt oder ist ungueltig: ${names.join(', ')}.`,
    );
  }
  const e = parsed.data;
  return new Client({
    host: e.PGHOST,
    port: e.PGPORT,
    database: e.PGDATABASE,
    user: e.FLOVU_OPERATOR_USER,
    password: e.FLOVU_OPERATOR_PASSWORD,
    connectionTimeoutMillis: CONNECT_TIMEOUT_MS,
  });
}

export function connectOperator(): Promise<Client> {
  return connectOrFail(newOperatorClient());
}
