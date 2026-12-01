import type { KnownCustomerCheck } from '@fluvo/schemas';
import { fitting } from './format.js';

// Beim gemerkten Kunden nur die Adresse zur Bestaetigung; einen Namen traegt das Ergebnis gar nicht. Die Etage ist
// Freitext („bei … klingeln“) und wird nicht vorgelesen.
export function speakCustomerCheck(result: KnownCustomerCheck): string {
  switch (result.outcome) {
    // Nichts zu sagen: Auch Anrufer ohne Nummer oder zum Abholen hoeren das; die KI fragt wie sonst weiter.
    case 'no_number':
    case 'not_found':
      return '';
    case 'known_without_address':
      return 'Zu diesem Anruf ist keine vollständige Adresse gespeichert.';
    case 'found': {
      const place =
        result.city_district === null
          ? result.postal_code
          : `${result.postal_code} ${result.city_district}`;
      return fitting(
        `Ich habe diese Adresse gespeichert: ${result.street} ${result.house_number}, ${place}. Stimmt die noch?`,
        `Ist die Adresse noch ${result.street} ${result.house_number}?`,
        'Ich habe eine gespeicherte Adresse. Soll ich sie verwenden?',
      );
    }
  }
}
