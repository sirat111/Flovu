import type { ModuleContext } from '@fluvo/core';
import { queueInitialPrintJobs, queueReprintJob } from './handlers.js';

// Druck-Modul (ADR 0056 Punkt 4): meldet sich unter seinem Entitlement-Schluessel am Verteiler an. Es
// importiert nur Kern, Schemas und Datenbank; `apps/api` ruft die Anmeldung.

export const PRINTING_MODULE_KEY = 'printing';

// Druckauftraege entstehen beim Anlegen einer quittierten Bestellung (ADR 0056 Punkt 6) und beim ausdruecklichen
// Nachdruck eines Exemplars (FA-06 4d).
export function registerPrintingModule(ctx: ModuleContext): void {
  ctx.events.on('order.created', queueInitialPrintJobs);
  ctx.events.on('order.reprinted', queueReprintJob);
}

export {
  receiptCopies,
  renderReceipt,
  type ReceiptCopy,
  type ReceiptInput,
  type ReceiptLine,
  type ReceiptTextSize,
  type ReprintTimes,
} from './receipt-layout.js';
export { toCp1252, toPrintableText } from './cp1252.js';
export { encodeStarPrnt } from './starprnt.js';
export {
  starCloudPrnt,
  type PollStatus,
  type PrintConfirmation,
  type PrintProvider,
} from './print-provider.js';
export {
  confirmPrintJob,
  fetchNextPrintJob,
  hasOpenCopyJob,
  hasOpenPrintJob,
  recordPrinterPoll,
  type OrderCopy,
} from './print-queue.js';
export {
  CONDITION_VALID_FOR_MS,
  derivePrinterState,
  FAILED_JOB_SHOWN_FOR_MS,
  findOverduePrintJobs,
  JOB_OVERDUE_REPORT_MS,
  JOB_WAITING_AFTER_MS,
  printJobCauseOf,
  PRINTER_SILENT_AFTER_MS,
  readOrderPrintCopies,
  readPrintingStatus,
  WAITING_LIST_LIMIT,
  type OverduePrintJob,
  type PrinterHealthInput,
} from './printer-health.js';
// Fuer eine Route, die vorab sagen will, dass ein Nachdruck ohne Drucker nichts druckt.
export { hasActivePrinter } from './handlers.js';
