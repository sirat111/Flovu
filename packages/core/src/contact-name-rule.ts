import type { OrderType } from '@fluvo/schemas';

// Lieferung und Abholung verlangen immer einen Namen. Beim Mitnehmen am Tresen wird ueber die
// Bestellnummer aufgerufen, der Name ist dort nur Pflicht, wenn das Restaurant es eingestellt hat
// (FA-05, ADR 0019). Verzweigt nie am Kanal.
export function requireContactName(orderType: OrderType, requireNameTakeaway: boolean): boolean {
  switch (orderType) {
    case 'delivery':
    case 'pickup':
      return true;
    case 'takeaway':
      return requireNameTakeaway;
  }
}
