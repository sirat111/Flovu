import type { ModuleContext } from '@fluvo/core';

// Druck-Modul (ADR 0056 Punkt 4): meldet sich unter seinem Entitlement-Schluessel am Verteiler an. Es
// importiert nur Kern, Schemas und Datenbank; `apps/api` ruft die Anmeldung.

export const PRINTING_MODULE_KEY = 'printing';

// Noch keine Handler: Sie kommen mit den Druckauftraegen (ADR 0056 Punkt 6).
export function registerPrintingModule(_ctx: ModuleContext): void {}

export {
  receiptCopies,
  renderReceipt,
  type ReceiptCopy,
  type ReceiptInput,
  type ReceiptLine,
  type ReceiptTextSize,
} from './receipt-layout.js';
export { toCp1252, toPrintableText } from './cp1252.js';
export { encodeStarPrnt } from './starprnt.js';
