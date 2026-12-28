import { readIntakeStaffing, type Clock } from '@fluvo/core';
import { appendOrderEvent, type Tx } from '@fluvo/db';
import {
  VoiceIntakeDeviceUnreachablePayloadSchema,
  type IntakePauseTrigger,
  type VoiceIntakeDeviceUnreachablePayload,
} from '@fluvo/schemas';

// Die Pause der KI bei stillem Annahme-Tablet im Ereignisprotokoll (ADR 0013 Punkt 1, ADR 0045). Sie entsteht erst, wenn
// die Stille eine Folge hat, und je Stille genau einmal: Der Schluessel ist das letzte Lebenszeichen, darum schreiben
// weitere Anrufe und Funktionsaufrufe derselben Stille nichts. Ein Ende-Ereignis gibt es nicht; ein Lebenszeichen liest
// das Protokoll nie.

// `reachable`: Das Tablet hat sich seit der Entscheidung wieder gemeldet; das Ende der Stille ist nicht mehr zu benennen,
// geschrieben wird nichts.
export type RecordIntakePauseResult = 'recorded' | 'already_recorded' | 'reachable';

export async function recordIntakePause(
  tx: Tx,
  { trigger }: { readonly trigger: IntakePauseTrigger },
  deps: Clock,
): Promise<RecordIntakePauseResult> {
  const { reachable, lastSeenAt } = await readIntakeStaffing(tx, deps.now());
  if (reachable) return 'reachable';
  const payload: VoiceIntakeDeviceUnreachablePayload =
    VoiceIntakeDeviceUnreachablePayloadSchema.parse({
      trigger,
      last_seen_at: lastSeenAt === null ? null : lastSeenAt.toISOString(),
    });
  const event = await appendOrderEvent(tx, {
    type: 'voice_intake.device_unreachable',
    actor: 'system',
    payload,
    idempotency_key: `intake-silent:${lastSeenAt === null ? 'never' : lastSeenAt.getTime()}`,
  });
  if (event.status === 'idempotency_key_reused') {
    throw new Error('recordIntakePause: Schluessel der Stille gehoert einem anderen Ereignis');
  }
  return event.status;
}
