import { ORDER_TYPE_LABEL } from '../orders/format';
import { isUnclearLock, phoneTailOf, type OrderDraft } from './order-draft';

// Beschriftung einer offenen Eingabe im Kopf von „Neue Bestellung“ (Prototyp annahme-bestellung):
// „Bestellart · Stand“, mit Rufnummer dazu deren letzte drei Ziffern — bei zwei Anrufen findet man so den
// richtigen. Der Stand bleibt immer sichtbar, damit „ungeklärt“ nie hinter den Ziffern verschwindet. Eine
// angelegte Eingabe behält die Ziffern der gesendeten Rufnummer; bei Mitnehmen gibt es keine (kein Anruf).
// Mehr Personendaten nie: kein Name, keine Notiz, nie die ganze Rufnummer.

function stateOf(draft: OrderDraft): string {
  const { submission } = draft;
  switch (submission.kind) {
    case 'created':
      return `${submission.order.orderNumber} angelegt`;
    case 'sending':
      return 'wird angelegt';
    case 'locked':
      return isUnclearLock(submission.reason) ? 'ungeklärt' : 'nicht angelegt';
    case 'editing': {
      const count = articleCount(draft);
      return count === 0 ? 'leer' : `${count} Artikel`;
    }
  }
}

export function articleCount(draft: OrderDraft): number {
  return draft.lines.reduce((sum, line) => sum + line.quantity, 0);
}

// Letzte drei Ziffern, die zu dieser Eingabe gehören; `null`, wenn keine zu zeigen sind.
function tailOf(draft: OrderDraft): string | null {
  if (draft.submission.kind === 'created') return draft.submission.phoneTail;
  if (draft.orderType === 'takeaway') return null;
  return phoneTailOf(draft.customer.phone);
}

function withTail(text: string, draft: OrderDraft): string {
  const tail = tailOf(draft);
  return tail === null ? text : `${text} · …${tail}`;
}

export function draftLabel(draft: OrderDraft): string {
  return withTail(`${ORDER_TYPE_LABEL[draft.orderType]} · ${stateOf(draft)}`, draft);
}

// Bestellart und Ziffern ohne Stand, für Sätze, die den Stand selbst nennen.
export function draftName(draft: OrderDraft): string {
  return withTail(ORDER_TYPE_LABEL[draft.orderType], draft);
}
