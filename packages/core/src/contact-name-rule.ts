import type { OrderType } from '@fluvo/schemas';

// Bei Lieferung und Abholung wird immer ein Name erwartet. Beim Mitnehmen am Tresen wird ueber die
// Bestellnummer aufgerufen, ein Name wird dort nur erwartet, wenn das Restaurant es eingestellt hat
// (FA-05, ADR 0019). Nur Hinweis fuer die Oberflaeche, keine Sperre beim Anlegen (Q62). Verzweigt nie
// am Kanal.
export function expectsContactName(orderType: OrderType, requireNameTakeaway: boolean): boolean {
  switch (orderType) {
    case 'delivery':
    case 'pickup':
      return true;
    case 'takeaway':
      return requireNameTakeaway;
  }
}
