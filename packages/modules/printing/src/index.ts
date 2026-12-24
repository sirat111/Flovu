import type { ModuleContext } from '@fluvo/core';
import type { OrderEventType } from '@fluvo/schemas';
import {
  followOrderType,
  queueAcknowledgedPrintJobs,
  queueChangedBonJobs,
  queueInitialPrintJobs,
  queueReprintJob,
  queueUnacknowledgedPrintJobs,
  withdrawUnwantedPrintJobs,
  type FirstBonSkip,
  type PrintSkip,
} from './handlers.js';
import { unacknowledgedPrintTimer } from './unacknowledged-print-timer.js';

// Druck-Modul (ADR 0056 Punkt 4): meldet sich unter seinem Entitlement-Schluessel am Verteiler an. Es
// importiert nur Kern, Schemas und Datenbank; `apps/api` ruft die Anmeldung.

export const PRINTING_MODULE_KEY = 'printing';

// Druckaufträge entstehen beim Anlegen einer quittierten Bestellung (ADR 0056 Punkt 6), beim Quittieren einer nicht
// quittiert angelegten (ADR 0010), beim Notdruck einer nicht rechtzeitig quittierten (FA-06 2a, Takt
// `unacknowledged-print-timer.ts`), beim ausdrücklichen Nachdruck eines Exemplars (FA-06 4d) und beim ausdrücklichen
// Wunsch nach dem geänderten Bon (FA-06 4e); ein Artwechsel vor dem ersten Druck tauscht die Exemplare (ADR 0008).
// Endet die Bestellung, zieht das die wartenden zurück: ein Storno alle (ADR 0009), jedes andere Ende alle außer einem
// bewusst angeforderten Nachdruck.
// `onChangedBonSkipped`, `onReprintSkipped`, `onFirstBonSkipped` und `onUnacknowledgedBonSkipped` erfahren je Ereignis
// einmal, dass ein geänderter Bon, ein Nachdruck, der erste Bon einer quittierten Bestellung oder der Notdruck einer
// nicht quittierten mangels aktivem Drucker entfiel; der Server meldet es, den Notdruck unter eigener Art. `now`
// ist die Uhr des Servers: Sie sagt, ob ein abgeholter Bon noch frisch ist. `listTenants` nennt dem Takt des Notdrucks
// die Restaurants; ohne Angabe sind es alle.
export interface PrintingModuleOptions {
  readonly onChangedBonSkipped?: (skip: PrintSkip) => void;
  readonly onReprintSkipped?: (skip: PrintSkip) => void;
  readonly onFirstBonSkipped?: (skip: FirstBonSkip) => void;
  readonly onUnacknowledgedBonSkipped?: (skip: FirstBonSkip) => void;
  readonly now?: () => Date;
  readonly listTenants?: (now: Date) => Promise<readonly string[]>;
}

// Jedes Ereignis, mit dem eine Bestellung einen Endzustand erreicht.
const ENDING_EVENTS = [
  'order.cancelled',
  'order.delivered',
  'order.handed_over',
  'order.ended_unpaid',
] as const satisfies readonly OrderEventType[];

export function registerPrintingModule(
  ctx: ModuleContext,
  options: PrintingModuleOptions = {},
): void {
  const { onChangedBonSkipped, onReprintSkipped, onFirstBonSkipped, onUnacknowledgedBonSkipped } =
    options;
  const { now, listTenants } = options;
  ctx.events.on('order.created', queueInitialPrintJobs);
  ctx.events.on('order.acknowledged', (tx, event) =>
    queueAcknowledgedPrintJobs(
      tx,
      event,
      onFirstBonSkipped === undefined ? {} : { onSkipped: onFirstBonSkipped },
    ),
  );
  ctx.events.on('order.printed_unacknowledged', (tx, event) =>
    queueUnacknowledgedPrintJobs(
      tx,
      event,
      onUnacknowledgedBonSkipped === undefined ? {} : { onSkipped: onUnacknowledgedBonSkipped },
    ),
  );
  ctx.events.on('order.reprinted', (tx, event) =>
    queueReprintJob(tx, event, {
      ...(onReprintSkipped === undefined ? {} : { onSkipped: onReprintSkipped }),
      ...(now === undefined ? {} : { now }),
    }),
  );
  ctx.events.on('order.amended', followOrderType);
  ctx.events.on('order.changed_bon_requested', (tx, event) =>
    queueChangedBonJobs(tx, event, {
      ...(onChangedBonSkipped === undefined ? {} : { onSkipped: onChangedBonSkipped }),
      ...(now === undefined ? {} : { now }),
    }),
  );
  for (const type of ENDING_EVENTS) ctx.events.on(type, withdrawUnwantedPrintJobs);
  ctx.timers.every(unacknowledgedPrintTimer(listTenants === undefined ? {} : { listTenants }));
}

export {
  receiptCopies,
  renderReceipt,
  type ReceiptCopy,
  type ReceiptInput,
  type ReceiptLine,
  type ChangedBon,
  type HandedOut,
  type ReceiptTextSize,
  type ReprintTimes,
} from './receipt-layout.js';
export {
  diffPositions,
  type PositionDiff,
  type PreviousRevision,
  type RemovedUnit,
  type RevisionContent,
} from './receipt-diff.js';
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
  isCopyHeld,
  nextOpenPrintJob,
  recordPrinterPoll,
  type OrderCopy,
  type WithdrawnJob,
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
export { hasActivePrinter, type FirstBonSkip, type PrintSkip } from './handlers.js';
// Für die Liste der offenen Bestellungen und die Live-Meldung: wo der Notdruck wirklich auf Papier ist.
export {
  readPrintedUnacknowledged,
  readUnacknowledgedPrintMark,
} from './unacknowledged-print-state.js';
// Für die Storno-Route: was mit dem Bon ist.
export { readCancelPrintOutcome } from './cancel-print-outcome.js';
// Für die Route des geänderten Bons: was sie vor dem Kern-Befehl sagen muss.
export { readChangedBonReadiness, type ChangedBonReadiness } from './changed-bon-readiness.js';
// Für die Änderungs-Route: wo der Bon jedes Exemplars steht.
export { readCopyPrintStates } from './copy-print-states.js';
// Für „Drucken“ und das Angebot nach dem Ändern: welche Exemplare ein geänderter Bon braucht.
export { readReprintCopies } from './reprint-copies.js';
export {
  readChangeSincePaper,
  readReprintNotice,
  readReprintState,
  readReprintStates,
  type ListedReprintNotice,
  type ListedReprintState,
  type ReprintState,
} from './reprint-notice.js';
