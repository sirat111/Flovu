import type { FastifyReply, FastifyRequest } from 'fastify';
import { ConcurrentKeyUseError } from '@fluvo/core';
import { UNMATCHED_ROUTE } from '@fluvo/schemas';
import type { ErrorReportPoint } from '../error-report/point.js';
import {
  checkReply,
  sendOutcome,
  type BodySchema,
  type CheckedOutcome,
  type CommandOutcome,
} from '../http-result.js';
import type { KeyConflictWatch } from '../key-conflict-watch.js';

// Ein Befehl der Angebots-Pflege mit Idempotenz-Schluessel: Tagespreise, Feiertage und Kombis. `run` liefert das
// Ergebnis schon geprueft (`checkOutcome` in der Transaktion des Befehls). Jede Art bekommt einen eigenen Sender mit dem
// Schema ihrer Ablehnungen.
export type KeyedSend = (
  request: FastifyRequest,
  reply: FastifyReply,
  tenantId: string,
  run: () => Promise<CheckedOutcome>,
  okStatus?: 200 | 201,
) => Promise<void>;

// Derselbe Schluessel lief im selben Augenblick in einer zweiten Anfrage: Der Kern hat zurueckgerollt. Wiederholbar,
// statt 500: Die Wiederholung wird wie jede Anfrage gegen den dann gespeicherten Stand entschieden.
const IN_PROGRESS = { ok: false, error: 'request_in_progress' } as const;
const RETRY_AFTER_SECONDS = '1';

// Der Konflikt steht einmal je Tenant und Route im Log; wiederholt er sich in kurzer Folge, geht er zusaetzlich als
// Unerwartetes auf den Meldeweg — nur mit Tenant und Routen-Muster, nie mit Angebot, Schluessel oder Namen. Den
// Waechter teilen sich die Sender aller Arten. `rejection` ist das Schema der Ablehnungen der Art: Kennt es
// `request_in_progress` nicht, scheitert schon der Aufbau der App.
export function keyedSender(
  keyConflicts: KeyConflictWatch,
  report: ErrorReportPoint,
  now: () => Date,
  rejection: BodySchema<CommandOutcome>,
): KeyedSend {
  checkReply(rejection, IN_PROGRESS);
  return async (
    request: FastifyRequest,
    reply: FastifyReply,
    tenantId: string,
    run: () => Promise<CheckedOutcome>,
    okStatus: 200 | 201 = 200,
  ): Promise<void> => {
    let result: CheckedOutcome;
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
      await reply
        .code(409)
        .header('Retry-After', RETRY_AFTER_SECONDS)
        .send(checkReply(rejection, IN_PROGRESS));
      return;
    }
    await sendOutcome(reply, result, okStatus);
  };
}
