import type { OrderCommandResult, OrdersApi } from '../api/orders';
import type { EndChoice } from './CancelSheet';
import { ADVANCE_ACTION, type OrderTarget } from './end-actions';
import { REASON_LABEL } from './reason-labels';

// Was eine Ebene beim Bestätigen schickt und bei Erfolg meldet. Der Schlüssel gehört der Ebene: ein
// neuer Versuch aus derselben Ebene wirkt nicht doppelt. Eine leere Notiz geht nicht mit.

export interface LayerRequest {
  readonly call: (api: OrdersApi) => Promise<OrderCommandResult>;
  // Der Satz nach dem Erfolg; der Storno nennt darin, was mit dem Bon ist.
  readonly doneText: (done: CommandDone) => string;
}

export type CommandDone = Extract<OrderCommandResult, { readonly status: 'ok' }>;

// Ein wiederholter Storno nennt den Bon wie der erste: Die Küche muss es auch dann wissen. Sonst sagt eine Wiederholung
// nur, dass schon beendet war. Eine Stelle für Ebenen und Knöpfe der Liste; ein fester Satz gilt wie ein berechneter.
export function doneOrAlready(
  doneText: string | LayerRequest['doneText'],
  done: CommandDone,
  already: string,
): string {
  if (!done.changed && done.printOutcome === undefined) return already;
  return typeof doneText === 'string' ? doneText : doneText(done);
}

// Ein Storno bekommt keinen Bon (ADR 0009). Liegt schon ein Exemplar in der Küche, muss sie es wissen; wartete der Bon
// noch, kommt er nicht mehr. Ohne Angabe des Servers bleibt der vorsichtige Satz.
function cancelDoneText(orderNumber: string, done: CommandDone): string {
  const head = `Bestellung ${orderNumber} storniert.`;
  if (done.printOutcome === 'already_out') {
    return `${head} Bon ist schon gedruckt, bitte der Küche Bescheid sagen.`;
  }
  if (done.printOutcome === 'withdrawn') return `${head} Der Bon wird nicht gedruckt.`;
  return `${head} Der Küche Bescheid sagen.`;
}

export function advanceRequest(target: OrderTarget, idempotencyKey: string): LayerRequest {
  const action = ADVANCE_ACTION[target.orderType];
  return {
    call: (api) => api.advanceOrder(target.id, { to: action.to, idempotency_key: idempotencyKey }),
    doneText: () => `Bestellung ${target.orderNumber} als ${action.past} beendet.`,
  };
}

export function endRequest(
  choice: EndChoice,
  target: OrderTarget,
  idempotencyKey: string,
): LayerRequest {
  const note = choice.note === undefined ? {} : { note: choice.note };
  if (choice.kind === 'cancel') {
    return {
      call: (api) =>
        api.cancelOrder(target.id, {
          reason: choice.reason,
          ...note,
          idempotency_key: idempotencyKey,
        }),
      doneText: (done) => cancelDoneText(target.orderNumber, done),
    };
  }
  return {
    call: (api) =>
      api.advanceOrder(target.id, {
        to: 'ended_unpaid',
        reason: choice.reason,
        ...note,
        idempotency_key: idempotencyKey,
      }),
    doneText: () => `Bestellung ${target.orderNumber} beendet: ${REASON_LABEL[choice.reason]}.`,
  };
}
