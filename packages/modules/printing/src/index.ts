import type { ModuleContext } from '@fluvo/core';
import { queueInitialPrintJobs } from './handlers.js';

// Druck-Modul (ADR 0056 Punkt 4): meldet sich unter seinem Entitlement-Schluessel am Verteiler an. Es
// importiert nur Kern, Schemas und Datenbank; `apps/api` ruft die Anmeldung.

export const PRINTING_MODULE_KEY = 'printing';

// Druckauftraege entstehen beim Anlegen einer quittierten Bestellung (ADR 0056 Punkt 6).
export function registerPrintingModule(ctx: ModuleContext): void {
  ctx.events.on('order.created', queueInitialPrintJobs);
}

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
export { starCloudPrnt, type PrintConfirmation, type PrintProvider } from './print-provider.js';
export { confirmPrintJob, fetchNextPrintJob, hasOpenPrintJob } from './print-queue.js';
