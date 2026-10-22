import type { OrderCommandResult, OrdersApi } from '../api/orders';
import type { EndChoice } from './CancelSheet';
import { ADVANCE_ACTION, type OrderTarget } from './end-actions';
import { REASON_LABEL } from './reason-labels';

// Was eine Ebene beim Bestätigen schickt und bei Erfolg meldet. Der Schlüssel gehört der Ebene: ein
// neuer Versuch aus derselben Ebene wirkt nicht doppelt. Eine leere Notiz geht nicht mit.

export interface LayerRequest {
  readonly call: (api: OrdersApi) => Promise<OrderCommandResult>;
  readonly doneText: string;
}

export function advanceRequest(target: OrderTarget, idempotencyKey: string): LayerRequest {
  const action = ADVANCE_ACTION[target.orderType];
  return {
    call: (api) => api.advanceOrder(target.id, { to: action.to, idempotency_key: idempotencyKey }),
    doneText: `Bestellung ${target.orderNumber} als ${action.past} beendet.`,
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
      doneText: `Bestellung ${target.orderNumber} storniert. Der Küche Bescheid sagen.`,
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
    doneText: `Bestellung ${target.orderNumber} beendet: ${REASON_LABEL[choice.reason]}.`,
  };
}
