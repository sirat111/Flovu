import type { FastifyReply, FastifyRequest } from 'fastify';
import { ConcurrentKeyUseError } from '@fluvo/core';
import { UNMATCHED_ROUTE } from '@fluvo/schemas';
import type { ErrorReportPoint } from '../error-report/point.js';
import { sendOutcome, type CommandOutcome } from '../http-result.js';
import type { KeyConflictWatch } from '../key-conflict-watch.js';

// Ein Befehl der Angebots-Pflege mit Idempotenz-Schluessel: Tagespreise, Feiertage und Kombis. `Outcome` ist das, was
// die jeweilige Art laut ihrem Antwort-Schema ergeben darf; jede Art bekommt einen eigenen, fest typisierten Sender
// (`KeyedSend<…>`), damit kein Aufruf ohne Typangabe am Antwort-Schema vorbei sendet.
export type KeyedSend<Outcome extends CommandOutcome> = (
  request: FastifyRequest,
  reply: FastifyReply,
  tenantId: string,
  run: () => Promise<Outcome>,
  okStatus?: 200 | 201,
) => Promise<void>;

// Derselbe Schluessel lief im selben Augenblick in einer zweiten Anfrage: Der Kern hat zurueckgerollt. Wiederholbar,
// statt 500: Die Wiederholung wird wie jede Anfrage gegen den dann gespeicherten Stand entschieden.
type InProgress = { readonly ok: false; readonly error: 'request_in_progress' };
const RETRY_AFTER_SECONDS = '1';

// Leer, wenn das Antwort-Schema der Art `request_in_progress` kennt; sonst verlangt `keyedSender` ein Argument vom Typ
// `never`, und der Aufruf kompiliert nicht.
type KnowsInProgress<Outcome> = InProgress extends Outcome ? [] : [needsRequestInProgress: never];

// Der Konflikt steht einmal je Tenant und Route im Log; wiederholt er sich in kurzer Folge, geht er zusaetzlich als
// Unerwartetes auf den Meldeweg — nur mit Tenant und Routen-Muster, nie mit Angebot, Schluessel oder Namen. `Outcome`
// wird beim Aufruf ausdruecklich genannt; den Waechter teilen sich die Sender aller Arten.
export function keyedSender<Outcome extends CommandOutcome>(
  keyConflicts: KeyConflictWatch,
  report: ErrorReportPoint,
  now: () => Date,
  ..._knowsInProgress: KnowsInProgress<Outcome>
): KeyedSend<Outcome> {
  const inProgress: InProgress = { ok: false, error: 'request_in_progress' };
  return async (
    request: FastifyRequest,
    reply: FastifyReply,
    tenantId: string,
    run: () => Promise<Outcome>,
    okStatus: 200 | 201 = 200,
  ): Promise<void> => {
    let result: Outcome;
    try {
      result = await run();
    } catch (error) {
      if (!(error instanceof ConcurrentKeyUseError)) throw error;
      const route = request.routeOptions.url ?? UNMATCHED_ROUTE;
      const seen = keyConflicts.conflict(tenantId, route, now());
      if (seen.warn) {
        request.log.warn(
          { tenant_id: tenantId, route },
          'offers: idempotency key used concurrently',
        );
      }
      if (seen.report) {
        request.log.error(
          { tenant_id: tenantId, route },
          'offers: idempotency key conflict keeps recurring',
        );
        report.server('server.unexpected', error, { route, tenantId });
      }
      await reply.code(409).header('Retry-After', RETRY_AFTER_SECONDS).send(inProgress);
      return;
    }
    await sendOutcome(reply, result, okStatus);
  };
}
