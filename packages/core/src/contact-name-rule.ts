import type { OrderType } from '@fluvo/schemas';

// Namenspflicht je Bestellart (AP-019, Plan B3; K5 `order_customer_details.contact_name`, FA-05
// Runde 57): Lieferung und Abholung verlangen immer einen Namen (KI/Annahme fragen danach). Beim
// Mitnehmen am Tresen ist er freiwillig (Aufruf ueber Bestellnummer) — Pflicht nur, wenn das
// Restaurant `require_name_takeaway` eingeschaltet hat (Einstellung je Restaurant, ADR 0019).
// Reine Regel; verzweigt an der Bestellart und der Einstellung, nie am Kanal ([FEST 3]).
export function requireContactName(orderType: OrderType, requireNameTakeaway: boolean): boolean {
  switch (orderType) {
    case 'delivery':
    case 'pickup':
      return true;
    case 'takeaway':
      return requireNameTakeaway;
  }
}
