import { closeQuietly, connectMigrator, type DbClient } from '@fluvo/db/testing';
import type { LightMyRequestResponse } from 'fastify';
import { untilBlockedBy } from './key-race.js';

// Prueft ohne Stoppuhr, dass eine Anfrage kuerzer auf die gesperrte Zeile eines Anrufs wartet als `lockWaitMs`: Sobald die
// Anfrage an `holder` haengt, wartet eine zweite Sitzung mit dieser Frist auf dieselbe Zeile. Gibt die zweite zuerst auf,
// ist die Frist der Anfrage laenger. Eine gemessene Dauer taugt dafuer nicht: Auf einem ausgelasteten Rechner waechst
// sie, die Reihenfolge bleibt.
//
// Die zweite Sitzung startet spaeter, bei gleicher Frist gewoenne die Anfrage. `lockWaitMs` gehoert deshalb zwischen die
// richtige Frist und die falsche, die auffallen soll. Geprueft ist ein Wartevorgang: PostgreSQL zaehlt die Frist je
// Sperre neu, ein zweiter Versuch der Anfrage bliebe unbemerkt.
export async function answerBeforeLockWaitOf(
  lockWaitMs: number,
  held: {
    readonly migrator: DbClient;
    readonly holder: DbClient;
    readonly tenantId: string;
    readonly providerCallId: string;
  },
  request: () => Promise<LightMyRequestResponse>,
): Promise<LightMyRequestResponse> {
  const pid = (await held.holder.query<{ pid: number }>('select pg_backend_pid() as pid')).rows[0]
    ?.pid;
  if (pid === undefined) throw new Error('test: no backend pid');
  const rival = await connectMigrator();
  let answered = false;
  const answer = request().finally(() => {
    answered = true;
  });
  // Scheitert schon das Warten unten, soll ein spaeterer Fehler der Anfrage die Ursache nicht verdecken.
  answer.catch(() => undefined);
  try {
    await untilBlockedBy(held.migrator, pid, () => answered);
    if (answered) throw new Error('test: the request answered without waiting for the row');
    await rival.query('begin');
    await rival.query(
      `select set_config('app.tenant_id', $1, true), set_config('lock_timeout', $2, true)`,
      [held.tenantId, `${lockWaitMs}ms`],
    );
    const rivalEnd = rival
      .query(`select id from voice_calls where provider_call_id = $1 for update`, [
        held.providerCallId,
      ])
      .then(
        () => 'the row was free',
        () => 'the other session gave up',
      );
    const first = await Promise.race([answer, rivalEnd]);
    if (typeof first === 'string') {
      throw new Error(
        `test: the request still waited after a lock wait of ${lockWaitMs} ms: ${first}`,
      );
    }
    return first;
  } finally {
    await closeQuietly(rival);
  }
}
