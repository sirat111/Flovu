import type { AddressCheck } from '@fluvo/schemas';
import { speakDistrictChoice } from './district-choice.js';
import { digitByDigit, euro, fitting, FREE_DELIVERY } from './format.js';

// Gebuehr, Mindestwert und Lieferzeit wie gepflegt; eine nicht gepflegte Lieferzeit wird nicht genannt, ein Betrag von
// null auch nicht. Die Postleitzahl steht im Satz, damit der Gast hoert, welche verstanden wurde.
export function speakAddressCheck(result: AddressCheck): string {
  switch (result.outcome) {
    case 'in_area': {
      const time =
        result.delivery_time_minutes === null
          ? ''
          : ` Die Lieferzeit ist etwa ${result.delivery_time_minutes} Minuten.`;
      const minimum =
        result.min_order_cents === 0 ? '' : `Mindestbestellwert ${euro(result.min_order_cents)}`;
      const fee = `Liefergebühr ${euro(result.delivery_fee_cents)}`;
      const costs =
        result.delivery_fee_cents === 0
          ? `${FREE_DELIVERY}${minimum === '' ? '' : ` ${minimum}.`}`
          : `${fee}${minimum === '' ? '' : `, ${minimum}`}.`;
      const terms = `${costs}${time}`;
      const postalCode = `Postleitzahl ${digitByDigit(result.postal_code)}`;
      return fitting(
        `Wir liefern nach ${result.zone_name}, ${postalCode}. ${terms}`,
        `Wir liefern dorthin, ${postalCode}. ${terms}`,
      );
    }
    case 'outside_area':
      return 'Die Adresse liegt nicht im Liefergebiet.';
    case 'zone_unavailable':
      return 'Diese Adresse kann ich nicht sicher zuordnen. Ich verbinde Sie mit dem Restaurant.';
    case 'ambiguous':
      return speakDistrictChoice(result.candidates);
    // Ohne Postleitzahl war die Strasse nicht eindeutig zu finden; ob sie falsch ist, weiss niemand.
    case 'street_not_found':
      return 'Wie ist die Postleitzahl?';
    case 'street_elsewhere': {
      const [only, another] = result.postal_codes;
      return only !== undefined && another === undefined
        ? `Die Straße kenne ich nur unter der Postleitzahl ${digitByDigit(only)}. Welche Postleitzahl stimmt?`
        : 'Die Straße kenne ich nur unter anderen Postleitzahlen. Wie ist die Postleitzahl?';
    }
  }
}
