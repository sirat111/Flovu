import { withTenant } from '@fluvo/db';
import { errorClassOf, recordIntakePause } from '@fluvo/module-voice';
import type { IntakePauseTrigger } from '@fluvo/schemas';
import type { FastifyRequest } from 'fastify';
import { routeOf, type RecordPause, type VoiceInputs } from './voice-retell-common.js';

// Die Pause der KI bei stillem Annahme-Tablet im Ereignisprotokoll (ADR 0045); die Frage vor dem Abheben und die
// Funktionsaufrufe teilen es sich. Meldete sich das Tablet seit der Entscheidung, schreibt der Befehl nichts.
export const recordPauseOf: RecordPause = (tenantId, trigger, now) =>
  withTenant(tenantId, (tx) => recordIntakePause(tx, { trigger }, { now: () => now }));

// Neben der Antwort her, in eigener Transaktion: Der Anrufer wartet nicht auf das Protokoll, und scheitert es, bleibt
// seine Antwort dieselbe. Wirft nie; ein Fehler geht an den Meldeweg, und der naechste Anruf derselben Stille versucht es
// erneut.
export async function noteIntakePause(
  inputs: VoiceInputs,
  request: FastifyRequest,
  tenantId: string,
  trigger: IntakePauseTrigger,
  now: Date,
): Promise<void> {
  try {
    await inputs.recordPause(tenantId, trigger, now);
  } catch (error) {
    request.log.error(
      {
        event: 'voice.intake_pause_failed',
        tenant_id: tenantId,
        trigger,
        error_class: errorClassOf(error),
      },
      'voice: recording the pause of a silent intake tablet failed',
    );
    inputs.report.server('server.unexpected', error, { route: routeOf(request), tenantId });
  }
}
