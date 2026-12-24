import type { FastifyPluginAsync } from 'fastify';
import {
  ConcurrentKeyUseError,
  lockOrderForDecision,
  readChangedBonRequest,
  readRecordedReprintDecision,
  recordReprintDecision,
  requestChangedBon,
  type RecordedReprintDecision,
} from '@fluvo/core';
import { type Tx } from '@fluvo/db';
import {
  hasActivePrinter,
  readChangedBonReadiness,
  readReprintState,
} from '@fluvo/module-printing';
import {
  isTerminalStatus,
  OrderIdSchema,
  ReprintDecisionBodySchema,
  type OnlyCopy,
  type ReprintDecisionBody,
  type ReprintDecisionNoticeChanged,
  type ReprintDecisionRecorded,
  type ReprintDecisionRefusal,
  type ReprintDecisionResult,
  type ReprintCopies,
  type ReprintReason,
  ReprintDecisionResponseSchema,
} from '@fluvo/schemas';
import type { ApiDeps } from '../deps.js';
import { checkOutcome, parseBody, sendOutcome, type CheckedOutcome } from '../http-result.js';
import { commandInTenant } from '../command-in-tenant.js';
import {
  actorOf,
  authOf,
  deviceThrottleKey,
  operatorMay,
  type RequestAuth,
} from '../plugins/auth.js';
import { throttlePreHandler, type KeyedThrottle } from '../throttle.js';

// Wahl aus dem nicht wegklickbaren Pflicht-Hinweis (FA-11 3d, ADR 0022 Punkt 9): „Drucken“ oder „Fahrer anders
// informiert“. Annahme und Inhaber dürfen beide; Restaurant und Akteur kommen nur aus der Sitzung, der Body ist strict
// und kennt nur Wahl und Schlüssel. Ob ein Hinweis offen ist, seinen Grund und den gedruckten Betrag leitet die Route
// aus der Papier-Grundlage ab (`readReprintState`); die neue Summe liest der Kern-Befehl. Gewählt wird je Hinweis
// einmal: Ist keiner offen — auch weil schon gewählt ist —, antwortet sie `nothing_to_decide`; ist die Bestellung
// inzwischen storniert, `order_cancelled`, sonst beendet (geliefert, übergeben) `order_ended` (eine Wiederholung einer
// schon protokollierten Wahl bleibt wirksam). Die
// Wahl gilt nur dem gesehenen Hinweis (`notice_seq`); kam seitdem eine Änderung dazu, antwortet sie `notice_changed`
// mit dem heutigen.
// Vor dem Lesen sperrt sie die Bestellzeile: Eine Änderung oder eine zweite Wahl wartet, bis diese Wahl steht, und
// die Sperren folgen derselben Reihenfolge wie beim Ändern (Zeile, dann die Sperre des Ereignis-Schreibers). „Drucken“ fordert in
// derselben Transaktion den geänderten Bon an, mit denselben Vorab-Prüfungen wie `POST /orders/:id/changed-bon`;
// scheitert die Anforderung, rollt auch die Wahl zurück. Eine fremde oder unbekannte Bestellung antwortet 404 wie eine
// ungültige ID.

export interface OrderReprintDecisionRoutesOptions {
  readonly deps: ApiDeps;
  // Eigene Instanz neben Nachdruck und geändertem Bon: ein Gerät, das eine Route ausschöpft, bremst die anderen
  // nicht.
  readonly throttle: KeyedThrottle;
}

type DecisionOutcome =
  | ReprintDecisionRecorded
  | ReprintDecisionNoticeChanged
  | { readonly ok: false; readonly error: ReprintDecisionRefusal | 'not_found' | 'invalid_input' };

const RECORDED: ReprintDecisionRecorded = { ok: true };
// Derselbe Schlüssel lief im selben Augenblick in einer zweiten Anfrage; wiederholbar wie beim Nachdruck.
const IN_PROGRESS: {
  readonly ok: false;
  readonly error: Extract<ReprintDecisionRefusal, 'request_in_progress'>;
} = { ok: false, error: 'request_in_progress' };
const RETRY_AFTER_SECONDS = '1';

// Der geänderte Bon braucht einen eigenen Schlüssel (einer gehört genau einem Ereignis). Er hängt an der ID der
// protokollierten Wahl, die nur der Server vergibt: Ein Client kann ihn nicht vorab belegen, und die Wiederholung des
// Tipps findet dieselbe Wahl und fordert den Bon nur einmal an.
function changedBonKeyOf(decisionId: string): string {
  return `reprint-decision:${decisionId}`;
}

// Scheitert die Anforderung des Bons nach der protokollierten Wahl, wirft die Route dies, damit die Transaktion beides
// zurückrollt; außerhalb wird es wieder zur Ablehnung.
class DecisionRolledBack extends Error {
  readonly outcome: DecisionOutcome;

  constructor(outcome: DecisionOutcome) {
    super('reprint decision rolled back');
    this.outcome = outcome;
  }
}

interface Decidable {
  readonly from_total_cents: RecordedReprintDecision['from_total_cents'];
  readonly reason: ReprintReason | undefined;
  readonly revision: number;
  // Was „Drucken“ anfordert, wie der Hinweis es nennt; bei einer Wiederholung steht es im Ereignis des Bons.
  readonly copies: ReprintCopies | undefined;
}

// „Drucken“: Die Antwort nennt die angeforderten Exemplare.
function printedAnswer(onlyCopy: OnlyCopy | undefined): ReprintDecisionRecorded {
  return { ok: true, copies: onlyCopy === undefined ? 'both' : 'driver_only' };
}

// Eine Wiederholung trägt Betrag und Grund des ersten Tipps; sie prüft Hinweis, Drucker und Aufträge nicht noch
// einmal. Sonst muss genau der gesehene Hinweis offen sein, und „Drucken“ braucht einen Drucker und keinen gerade
// abgeholten Bon.
async function decidable(
  tx: Tx,
  scope: { readonly tenantId: string; readonly orderId: string },
  body: ReprintDecisionBody,
  recorded: RecordedReprintDecision | null,
  now: Date,
): Promise<
  | Decidable
  | { readonly refusal: ReprintDecisionRefusal }
  | { readonly changed: ReprintDecisionNoticeChanged }
  | null
> {
  const state = await readReprintState(tx, scope);
  // In diesem Restaurant nicht zu sehen (RLS): wie eine unbekannte ID.
  if (state === null) return null;
  if (recorded !== null) {
    return {
      from_total_cents: recorded.from_total_cents,
      reason: recorded.reason,
      revision: state.revision,
      copies: undefined,
    };
  }
  // Inzwischen storniert oder anderswo geliefert bzw. übergeben: je eine eigene Ablehnung, die die Annahme so nennt —
  // nicht „schon entschieden“, zu wählen gab es dort nichts.
  if (state.status === 'cancelled') return { refusal: 'order_cancelled' };
  if (isTerminalStatus(state.status)) return { refusal: 'order_ended' };
  if (state.notice === null) return { refusal: 'nothing_to_decide' };
  if (state.notice.notice_seq !== body.notice_seq) {
    return { changed: { ok: false, error: 'notice_changed', reprint_notice: state.notice } };
  }
  if (body.decision === 'printed') {
    if (!(await hasActivePrinter(tx, { tenantId: scope.tenantId }))) {
      return { refusal: 'no_printer' };
    }
    // Ein offener Hinweis heißt: Es liegt ein Bon auf Papier, und für den Fahrer wartet keiner. „Wartet“ und „nichts
    // gedruckt“ kann die Bereitschaft hier also nicht sagen; offen bleibt nur, dass gerade ein Bon abgeholt ist.
    // Druckt nur das Fahrer-Exemplar, steht ihm nur ein gerade abgeholter Fahrer-Bon im Weg.
    const driverOnly = state.notice.copies === 'driver_only';
    const readiness = await readChangedBonReadiness(
      tx,
      driverOnly ? { ...scope, onlyCopy: 'fahrer_kunde' } : scope,
      now,
    );
    if (readiness === 'busy') return { refusal: 'changed_bon_copy_busy' };
  }
  return {
    from_total_cents: state.notice.from_total_cents,
    reason: state.notice.reason,
    revision: state.revision,
    copies: state.notice.copies,
  };
}

async function decideInTenant(
  tx: Tx,
  auth: RequestAuth,
  orderId: string,
  body: ReprintDecisionBody,
  deps: ApiDeps,
): Promise<DecisionOutcome> {
  const scope = { tenantId: auth.tenantId, orderId };
  const key = { orderId, idempotencyKey: body.idempotency_key };
  if (!(await lockOrderForDecision(tx, orderId))) return { ok: false, error: 'not_found' };
  const checked = await decidable(
    tx,
    scope,
    body,
    await readRecordedReprintDecision(tx, key),
    deps.now(),
  );
  if (checked === null) return { ok: false, error: 'not_found' };
  if ('refusal' in checked) return { ok: false, error: checked.refusal };
  if ('changed' in checked) return checked.changed;
  const actor = actorOf(auth);
  const result: ReprintDecisionResult = await recordReprintDecision(
    tx,
    {
      decision: body.decision,
      idempotency_key: body.idempotency_key,
      order_id: orderId,
      actor,
      from_total_cents: checked.from_total_cents,
      ...(checked.reason === undefined ? {} : { reason: checked.reason }),
    },
    deps,
  );
  if (!result.ok || body.decision !== 'printed') return result.ok ? RECORDED : result;

  const recorded = await readRecordedReprintDecision(tx, key);
  if (recorded === null) throw new Error('reprint decision vanished inside the transaction');
  const bonKey = changedBonKeyOf(recorded.id);
  const requested = await readChangedBonRequest(tx, { orderId, idempotencyKey: bonKey });
  if (requested !== null) return printedAnswer(requested.only_copy);
  // Welche Exemplare, sagt der Hinweis (`readReprintCopies`); ohne ihn beide.
  const driverOnly = checked.copies === 'driver_only';
  const bon = await requestChangedBon(
    tx,
    {
      order_id: orderId,
      actor,
      revision: checked.revision,
      idempotency_key: bonKey,
      ...(driverOnly ? { only_copy: 'fahrer_kunde' as const } : {}),
    },
    deps,
  );
  if (!bon.ok) throw new DecisionRolledBack({ ok: false, error: bon.error });
  return printedAnswer(bon.only_copy);
}

export const orderReprintDecisionRoutes: FastifyPluginAsync<
  OrderReprintDecisionRoutesOptions
> = async (app, opts) => {
  app.addHook('preHandler', app.requireSession);
  // Gezählt wird vor der Body-Prüfung, damit auch ungültige Versuche Budget kosten.
  const throttle = throttlePreHandler(
    opts.throttle,
    deviceThrottleKey,
    opts.deps.now,
    'throttle.reprint_decision',
  );

  app.post<{ readonly Params: { readonly id: string } }>(
    '/orders/:id/reprint-decision',
    { ...operatorMay('receipt'), preHandler: throttle },
    async (request, reply) => {
      const auth = authOf(request);
      const body = await parseBody(ReprintDecisionBodySchema, request.body, reply);
      if (body === undefined) return reply;
      const orderId = OrderIdSchema.safeParse(request.params.id);
      if (!orderId.success) return reply.code(404).send({ error: 'not_found' });
      let result: CheckedOutcome;
      try {
        result = await commandInTenant(auth.tenantId, [ReprintDecisionResponseSchema], (tx) =>
          decideInTenant(tx, auth, orderId.data, body, opts.deps),
        );
      } catch (error) {
        if (error instanceof DecisionRolledBack) {
          result = checkOutcome(error.outcome, ReprintDecisionResponseSchema);
        } else if (error instanceof ConcurrentKeyUseError) {
          return reply.code(409).header('Retry-After', RETRY_AFTER_SECONDS).send(IN_PROGRESS);
        } else {
          // Damit ein Serverfehler auffindbar bleibt: nur IDs. Der Fehler selbst geht an den Fehler-Handler.
          request.log.error(
            { event: 'reprint_decision_failed', tenant_id: auth.tenantId, order_id: orderId.data },
            'reprint decision: command failed',
          );
          throw error;
        }
      }
      await sendOutcome(reply, result);
      return reply;
    },
  );
};
