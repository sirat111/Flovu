import {
  confirmOperatorCode,
  type OperatorSession,
  type OperatorSessions,
  verifyTotpCode,
} from '@fluvo/core/operator-auth';
import type { FastifyRequest } from 'fastify';
import type { ErrorReportPoint } from '../error-report/point.js';
import type { CustomerAccessEntry } from './areas/types.js';
import { reportOperatorLocked, reportTotpKeyMismatch } from './credential-reports.js';
import {
  notifySessionEnded,
  type OperatorSessionEnded,
  operatorSessionToken,
} from './session-guard.js';

// Der Weg vom Betreiber-Bereich in den Betrieb eines Kunden (ADR 0075 Punkt 1 und 6): erst der Code der laufenden
// Sitzung, dann ein Einmal-Ticket fuer genau ein Restaurant. Den Speicher der Tickets kennt dieser Ordner nicht; die
// Einhaengestelle reicht das Ausstellen als Funktion herein. Ticket, Code und Konto stehen in keiner Logzeile.

export interface CustomerAccessRequest {
  readonly accountId: string;
  readonly tenantId: string;
}

export interface CustomerAccessTicket extends CustomerAccessRequest {
  readonly credentialsMark: string;
}

export interface CustomerAccessOptions {
  // Ganze Adresse des Einloese-Wegs unter dem Restaurant-Namen.
  readonly redeemUrl: string;
  readonly issueTicket: (target: CustomerAccessTicket) => string;
  // Schreibt die Anfrage ins Betreiber-Protokoll, nach dem bestaetigten Code und vor dem Ticket. Ein Wurf heisst, es
  // gibt kein Ticket: Kein Zugriff ohne Spur.
  readonly recordRequest: (request: CustomerAccessRequest) => Promise<void>;
}

export interface CustomerAccessDeps extends CustomerAccessOptions {
  readonly sessions: OperatorSessions;
  readonly now: () => Date;
  readonly totpKey: Buffer;
  readonly report: ErrorReportPoint;
  readonly onSessionEnded?: OperatorSessionEnded;
}

export function createCustomerAccess(deps: CustomerAccessDeps): CustomerAccessEntry {
  // Das Konto traegt keine Sitzung mehr: Sie endet jetzt, und mit ihr Zugriff und offenes Ticket, nicht erst mit der
  // naechsten Anfrage.
  async function endSession(request: FastifyRequest, accountId: string): Promise<void> {
    const token = operatorSessionToken(request);
    if (token !== undefined) deps.sessions.end(token);
    await notifySessionEnded(request.log, deps.onSessionEnded, accountId);
  }

  // Wer sich abmeldet, waehrend der Code geprueft wird, hat keine Sitzung mehr. Abmelden raeumt offene Tickets weg;
  // dieses entstuende erst danach und ueberlebte es.
  function isStillSignedIn(request: FastifyRequest, session: OperatorSession): boolean {
    const token = operatorSessionToken(request);
    if (token === undefined) return false;
    return deps.sessions.resolve(token, deps.now())?.accountId === session.accountId;
  }

  return {
    async enter(request, session, { tenantId, code }) {
      const { accountId, credentialsMark } = session;
      const confirmed = await confirmOperatorCode(
        { accountId, credentialsMark, code },
        { now: deps.now, totpKey: deps.totpKey, verifyCode: verifyTotpCode },
      );
      if (!confirmed.ok) {
        if (confirmed.reason === 'totp_key_mismatch') {
          reportTotpKeyMismatch(request, deps.report);
          return { ok: false, reason: 'key_mismatch' };
        }
        if ('lockedNow' in confirmed) reportOperatorLocked(request, deps.report);
        else if (confirmed.reason === 'wrong_code') return { ok: false, reason: 'wrong_code' };
        await endSession(request, accountId);
        return { ok: false, reason: 'session_ended' };
      }
      if (!isStillSignedIn(request, session)) return { ok: false, reason: 'session_ended' };
      await deps.recordRequest({ accountId, tenantId });
      // Noch einmal, weil das Schreiben Zeit brauchte: Zwischen dieser Pruefung und dem Ausstellen liegt kein Warten.
      if (!isStillSignedIn(request, session)) return { ok: false, reason: 'session_ended' };
      const ticket = deps.issueTicket({ accountId, tenantId, credentialsMark });
      request.log.info(
        { event: 'operator.customer_access_ticket_issued', tenant_id: tenantId },
        'operator access: ticket issued',
      );
      return { ok: true, ticket, redeemUrl: deps.redeemUrl };
    },
  };
}
