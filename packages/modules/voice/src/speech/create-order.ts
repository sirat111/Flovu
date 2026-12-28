import type { CreateOrderCheck, OrderRejectionReason } from '@fluvo/schemas';
import { SAY_INTAKE_UNREACHABLE, SAY_LARGE_ORDER } from './handover.js';
import { spokenMoment } from './requested-time.js';

// Der Satz zu einem Ergebnis von `create_order`. Der Abschlusssatz nennt keine Bestellnummer und nichts zur Person
// (ADR 0070): nur, dass die Bestellung aufgenommen ist, und die vorgelesene Zeit bzw. die Wunschzeit, wenn es eine gibt.
export function speakCreateOrderCheck(result: CreateOrderCheck): string {
  switch (result.outcome) {
    case 'ordered':
      return closingOf(result);
    case 'total_changed':
      // Danach kommt erst die ganze neue Zusammenfassung; wer vorher auflegt, soll es wissen.
      return 'Der Preis hat sich gerade geändert, bestellt ist noch nichts.';
    case 'already_ordered':
      return 'Ihre Bestellung ist bereits aufgenommen. Für Änderungen verbinde ich Sie mit dem Restaurant.';
    case 'day_closed':
      return 'Wir nehmen heute leider keine Bestellungen mehr an. Ich verbinde Sie mit dem Restaurant.';
    case 'intake_unreachable':
      return SAY_INTAKE_UNREACHABLE;
    case 'large_order':
      return SAY_LARGE_ORDER;
    case 'quote_superseded':
    case 'quote_unknown':
    case 'quote_expired':
      return 'Das kann ich so nicht aufnehmen. Ich verbinde Sie mit dem Restaurant.';
    case 'order_rejected':
      return rejectedOf(result.reason);
  }
}

// Seit dem Vorlesen hat sich etwas geaendert, das der Kern nicht annimmt. Der Satz nennt den Grund nur, wo er dem Gast
// hilft; welches Gericht oder welche Adresse, klaert das Restaurant.
function rejectedOf(reason: OrderRejectionReason): string {
  const handOver = 'Ich verbinde Sie mit dem Restaurant.';
  switch (reason) {
    case 'item_unavailable':
      return `Ein Gericht ist gerade leider nicht mehr zu haben. ${handOver}`;
    case 'outside_delivery_area':
    case 'delivery_unavailable':
      return `Dorthin können wir gerade leider nicht liefern. ${handOver}`;
    case 'closed':
      return `Wir nehmen gerade leider keine Bestellungen an. ${handOver}`;
    default:
      return `Das kann ich so leider nicht aufnehmen. ${handOver}`;
  }
}

function closingOf(result: Extract<CreateOrderCheck, { readonly outcome: 'ordered' }>): string {
  const taken = 'Vielen Dank, Ihre Bestellung ist aufgenommen.';
  if (result.requested_time !== undefined) {
    const at = spokenMoment(result.requested_time);
    return result.order_type === 'delivery'
      ? `${taken} Wir liefern ${at}.`
      : `${taken} Sie ist ${at} abholbereit.`;
  }
  if (result.quoted_minutes === null) return taken;
  const when =
    result.order_type === 'delivery'
      ? `Sie ist in etwa ${result.quoted_minutes} Minuten bei Ihnen.`
      : `Sie ist in etwa ${result.quoted_minutes} Minuten abholbereit.`;
  return `${taken} ${when}`;
}
