import { previewFailedText } from '../new-order/delivery-format';
import { rejectionText } from '../new-order/OrderTicket';
import { previewRejectionOf, type OrderPreviewState } from '../new-order/use-order-preview';

// Was die Summe beim Ändern ansagt (WCAG 4.1.3), nie mit Betrag. Anders als beim Anlegen ist „neu gerechnet“
// selbst die Nachricht: Wer eine Position tauscht, muss hören, dass die alte Summe nicht mehr gilt. Die Öffnungszeit
// und der Mindestwert sperren hier nichts und klingen deshalb nicht wie eine Ablehnung (FA-11, ADR 0040).

export interface AmendSumSaid {
  readonly text: string;
  // Stand des Zettels, zu dem das Gesagte gehört. Derselbe Text zu einem neuen Stand wird wieder angesagt.
  readonly versionKey: string;
  // Die Summe galt gerade nicht: Steht sie wieder da, ist das eine eigene Nachricht.
  readonly problem: boolean;
  // Neuer Textknoten je Ansage, damit auch ein gleicher Wortlaut gehört wird.
  readonly id: number;
}

const BELOW_MINIMUM_TEXT = 'Unter dem Mindestbestellwert, Speichern geht trotzdem.';
const NEW_TOTAL_TEXT = 'Neue Summe berechnet.';
const NEW_GOODS_TEXT = 'Warenwert neu berechnet.';
const TOTAL_BACK_TEXT = 'Summe steht wieder da.';

// Der Zettel beim Einhängen: Die erste Antwort dazu ist nichts Neues.
export function firstSumSaid(versionKey: string): AmendSumSaid {
  return { text: '', versionKey, problem: false, id: 0 };
}

// Dasselbe Objekt heißt: nichts Neues ansagen.
export function nextAmendSumSaid(
  last: AmendSumSaid,
  preview: OrderPreviewState,
  versionKey: string,
): AmendSumSaid {
  const say = (text: string, problem: boolean): AmendSumSaid =>
    text === last.text && problem === last.problem && versionKey === last.versionKey
      ? last
      : { text, versionKey, problem, id: last.id + 1 };
  const changed = versionKey !== last.versionKey;
  switch (preview.kind) {
    case 'pending':
    case 'empty':
    case 'expired':
    // Ohne Verbindung spricht die Hülle.
    case 'offline':
    // Gesperrt: Den Stand sagt der Hinweis am Zettel.
    case 'held':
      return last;
    case 'failed':
      return say(`${previewFailedText(preview.failure)}.`, true);
    case 'rate_limited':
      return say('Summe kurz gebremst — gleich erneut.', true);
    case 'invalid':
      return say('Keine Summe für diese Angaben.', true);
    case 'ready': {
      const rejection = previewRejectionOf(preview.preview);
      if (rejection === 'below_minimum_order') {
        // Dieselbe Antwort zum selben Stand: gesagt ist es schon, auch in der längeren Form.
        if (!changed && last.text.endsWith(BELOW_MINIMUM_TEXT)) return last;
        return say(changed ? `${NEW_TOTAL_TEXT} ${BELOW_MINIMUM_TEXT}` : BELOW_MINIMUM_TEXT, false);
      }
      if (rejection !== null && rejection !== 'closed') return say(rejectionText(rejection), true);
      if (changed) {
        return say(preview.preview.quote.charge === null ? NEW_GOODS_TEXT : NEW_TOTAL_TEXT, false);
      }
      return last.problem ? say(TOTAL_BACK_TEXT, false) : last;
    }
  }
}
