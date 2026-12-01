import type { AddressCheck } from '@fluvo/schemas';
import { speakDistrictChoice } from './district-choice.js';
import { euro, fitting } from './format.js';

// Gebuehr, Mindestwert und Lieferzeit wie gepflegt; eine nicht gepflegte Lieferzeit wird nicht genannt.
export function speakAddressCheck(result: AddressCheck): string {
  switch (result.outcome) {
    case 'in_area': {
      const time =
        result.delivery_time_minutes === null
          ? ''
          : ` Die Lieferzeit ist etwa ${result.delivery_time_minutes} Minuten.`;
      const terms = `Liefergebühr ${euro(result.delivery_fee_cents)}, Mindestbestellwert ${euro(result.min_order_cents)}.${time}`;
      return fitting(
        `Wir liefern nach ${result.zone_name}. ${terms}`,
        `Wir liefern dorthin. ${terms}`,
      );
    }
    case 'outside_area':
      return 'Die Adresse liegt nicht im Liefergebiet.';
    case 'zone_unavailable':
      return 'Diese Adresse kann ich nicht sicher zuordnen. Ich verbinde Sie mit dem Restaurant.';
    case 'ambiguous':
      return speakDistrictChoice(result.candidates);
    case 'street_not_found':
      return 'Die Straße habe ich nicht gefunden. Wie ist die Postleitzahl?';
  }
}
