import { pgError, sql, type Tx } from '@fluvo/db';
import {
  OrderChangedBonRequestedPayloadSchema,
  OrderReprintedPayloadSchema,
  OrderStatusSchema,
  OrderTypeSchema,
  isTerminalStatus,
  type DispatchedEvent,
  type OrderStatus,
  type PrintBonType,
  type PrintCopyLabel,
  type PrintJobTrigger,
} from '@fluvo/schemas';
import { holdsCopy, onActivePrinter, onPaper } from './paper-rule.js';
import type { OrderCopy } from './print-queue.js';
import {
  logFirstBonSkipped,
  warnChangedBonSkipped,
  warnReprintSkipped,
  type ChangedBonSkipReason,
  type ReprintSkipReason,
} from './printing-log.js';
import { receiptCopies } from './receipt-layout.js';

// Druckauftraege beim Anlegen (FA-06, ADR 0056 Punkt 6). Entschieden wird am Merkmal `acknowledged`, nie am Kanal
// (Regel 3): Die Handanlage ist quittiert (ADR 0010), eine KI-Bestellung ohne Quittierung bekommt hier nichts, sondern
// erst beim Quittieren (`queueAcknowledgedPrintJobs`) oder beim Notdruck (`queueUnacknowledgedPrintJobs`). Der Handler
// laeuft in der Tenant-Transaktion des Verteilers; jede Abfrage bindet zusaetzlich an `tenant_id` (Regel 6).
// Zugestellt wird mindestens einmal, deshalb ist das Anlegen ueber den Idempotenz-Schluessel wiederholbar.

const BON_TYPE: Extract<PrintBonType, 'initial'> = 'initial';
const TRIGGER: Extract<PrintJobTrigger, 'ack'> = 'ack';
const TIMEOUT: Extract<PrintJobTrigger, 'timeout'> = 'timeout';
const REPRINT: Extract<PrintBonType, 'reprint'> = 'reprint';
const CHANGED: Extract<PrintBonType, 'changed'> = 'changed';
const MANUAL: Extract<PrintJobTrigger, 'manual'> = 'manual';

const UNIQUE_VIOLATION = '23505';
// Hoechstens ein offener Auftrag je Bestellung und Exemplar (ADR 0056 Punkt 6); pg meldet den Indexnamen.
const OPEN_COPY_UNIQUE = 'print_jobs_open_copy_uq';

type OrderRow = {
  order_type: string;
  current_revision: number;
  acknowledged: boolean;
  status: string;
};

export function queueInitialPrintJobs(tx: Tx, event: DispatchedEvent): Promise<void> {
  return queueFirstPrints(tx, event, { trigger: TRIGGER });
}

// Bon nach dem Quittieren (ADR 0010, ADR 0056 Punkt 6): Eine nicht quittiert angelegte Bestellung — so legt die
// Telefon-KI an — bekommt ihre Erstdrucke, sobald sie quittiert ist. Derselbe Weg und derselbe Schluessel wie beim
// Anlegen: Hat schon `order.created` gedruckt (quittiert angelegt, oder vor dessen Zustellung quittiert), entsteht
// nichts Neues, und eine erneute Zustellung legt nichts doppelt an. Fehlt ein aktiver Drucker, entfaellt der Bon nicht
// still: eine Warnzeile und `onSkipped`, wie beim Nachdruck.
export function queueAcknowledgedPrintJobs(
  tx: Tx,
  event: DispatchedEvent,
  hooks: FirstBonHooks = {},
): Promise<void> {
  return queueFirstPrints(tx, event, { trigger: TRIGGER, hooks });
}

// Notdruck (FA-06 2a): Der Kern hat festgehalten, dass niemand rechtzeitig quittiert hat. Wird bis zur Zustellung doch
// noch quittiert, entsteht derselbe eine Satz; der Auftrag der Quittierung findet ihn vor.
export function queueUnacknowledgedPrintJobs(
  tx: Tx,
  event: DispatchedEvent,
  hooks: FirstBonHooks = {},
): Promise<void> {
  return queueFirstPrints(tx, event, { trigger: TIMEOUT, hooks });
}

// `hooks`: erfahren, dass der Bon mangels Drucker entfiel; beim Anlegen gibt es keine.
interface FirstPrintCause {
  readonly trigger: typeof TRIGGER | typeof TIMEOUT;
  readonly hooks?: FirstBonHooks;
}

// Fuer alle Ausloeser gilt dieselbe Ende-Regel: Eine erst nach dem Anlegen quittierte Bestellung, die beim Zustellen
// schon storniert oder beendet ist, druckt nicht mehr, der Bon ginge an eine Kueche, die nichts mehr zu tun hat
// (ADR 0009); eine Info-Zeile nennt die Bestellung. Sonst entschiede die Reihenfolge der Zustellung, ob sie doch noch
// einen Bon bekommt: Wird vor der Zustellung von `order.created` quittiert, findet schon dieser Handler sie quittiert.
// Eine quittiert angelegte Bestellung (von Hand) druckt beim Anlegen wie bisher; ein Storno zieht ihren wartenden
// Auftrag zurueck. Der Notdruck gilt nur offenen Bestellungen, dort endet jede beendete hier.
// Gibt es schon einen Erstdruck, der lebt oder auf Papier ist, entsteht kein zweiter Satz, gleich fuer welches Exemplar:
// Wird eine notgedruckte Abholung zur Lieferung und danach quittiert, kaemen sonst beide. Nach einem Artwechsel wird der
// geaenderte Bon nur angeboten (FA-11). Ein Auftrag, der an einem widerrufenen Drucker wartet, druckt nie: Sobald ein
// aktiver Drucker da ist, weicht er, und genau dieses Exemplar geht dorthin, auch wenn ein anderes schon gedruckt ist.
async function queueFirstPrints(
  tx: Tx,
  event: DispatchedEvent,
  cause: FirstPrintCause,
): Promise<void> {
  if (event.order_id === null) return;
  const tenantId = event.tenant_id;
  const orderId = event.order_id;
  const ids = { tenant_id: tenantId, order_id: orderId, event_id: event.id };

  const skipped = await placeFirstPrints(tx, { tenantId, orderId }, cause.trigger);
  if (skipped === null || (skipped === 'no_printer' && cause.hooks === undefined)) return;
  logFirstBonSkipped(skipped, ids);
  if (skipped === 'no_printer') {
    cause.hooks?.onSkipped?.({ reason: skipped, tenantId, orderId, eventId: event.id });
  }
}

interface FirstPrintOrder {
  readonly tenantId: string;
  readonly orderId: string;
}

// Der Notdruck ist festgehalten, aber kein Drucker hat ihn (`ordersMissingFirstPrint`): Der Takt legt ihn am aktiven
// Drucker nach. Entfaellt er jetzt doch, ist das kein Vorfall; der fehlende Drucker ist schon gemeldet.
export async function placeMissingFirstPrints(tx: Tx, order: FirstPrintOrder): Promise<void> {
  await placeFirstPrints(tx, order, TIMEOUT);
}

// Welche dieser Bestellungen auf einen Erstdruck warten, den kein Drucker hat: Er liegt an einem widerrufenen Drucker,
// oder es gab beim Anlegen keinen.
export async function ordersMissingFirstPrint(
  tx: Tx,
  scope: { readonly tenantId: string; readonly orderIds: readonly string[] },
): Promise<readonly string[]> {
  if (scope.orderIds.length === 0) return [];
  const res = await tx.execute<{ id: string }>(sql`
    select o.id
      from orders o
     where o.tenant_id = ${scope.tenantId}
       and o.id in (${sql.join(
         scope.orderIds.map((id) => sql`${id}`),
         sql`, `,
       )})
       and (
         not exists (
           select 1 from print_jobs p
            where p.tenant_id = ${scope.tenantId} and p.order_id = o.id and p.bon_type = ${BON_TYPE}
              and ${livesOrOnPaper(sql`p`)}
         )
         or exists (
           select 1 from print_jobs p
            where p.tenant_id = ${scope.tenantId} and p.order_id = o.id and p.bon_type = ${BON_TYPE}
              and ${waitsAtRevokedPrinter(sql`p`)}
         )
       )
     order by o.created_at, o.id
  `);
  return res.rows.map((row) => row.id);
}

async function placeFirstPrints(
  tx: Tx,
  { tenantId, orderId }: FirstPrintOrder,
  trigger: FirstPrintCause['trigger'],
): Promise<'order_ended' | 'no_printer' | null> {
  // Der aktuelle Stand, nicht die Payload des Ereignisses: Bei verspaeteter Zustellung zaehlt die heutige Fassung.
  const orders = await tx.execute<OrderRow>(sql`
    select order_type, current_revision, acknowledged, status
      from orders
     where tenant_id = ${tenantId} and id = ${orderId}
  `);
  const order = orders.rows[0];
  // Das Ereignis verweist per Fremdschluessel auf die Bestellung; fehlt sie, ist eine Invariante verletzt.
  if (order === undefined) throw new Error('printing: order of a first print not found');
  const unacknowledgedPrint = trigger === TIMEOUT;
  if (!order.acknowledged && !unacknowledgedPrint) return null;
  const { exists, strandedCopies } = await readFirstPrints(tx, tenantId, orderId);
  if (exists && strandedCopies.length === 0) return null;
  if (
    isTerminalStatus(OrderStatusSchema.parse(order.status)) &&
    (unacknowledgedPrint || (await acknowledgedAfterCreation(tx, tenantId, orderId)))
  ) {
    return 'order_ended';
  }

  const printer = await oldestActivePrinter(tx, tenantId);
  // Ohne Drucker gibt es nichts zu drucken; die Zustellung gilt trotzdem als erledigt.
  if (printer === undefined) return 'no_printer';

  await withdrawStrandedFirstPrints(tx, tenantId, orderId);
  const cancelled = OrderStatusSchema.parse(order.status) === 'cancelled';
  const orderType = OrderTypeSchema.parse(order.order_type);
  for (const copy of receiptCopies(orderType)) {
    if (exists && !strandedCopies.includes(copy)) continue;
    // Der Schluessel haengt bewusst nicht vom Ausloeser ab: Ein spaeterer Druck nach Quittierung findet denselben
    // Schluessel vor und erzeugt keinen zweiten Erstdruck. Gehoert er einem zurueckgezogenen Auftrag, der nie druckte
    // (Drucker getauscht), haengt der Ersatz am neuen Drucker, je Tausch einer; ein Storno bekommt keinen.
    const orderKey = `${BON_TYPE}:${orderId}:${copy}`;
    const replaces = await hasJobWithKey(tx, tenantId, orderKey);
    if (replaces && cancelled) continue;
    const idempotencyKey = replaces ? `${orderKey}:${printer}` : orderKey;
    await tx.execute(sql`
      insert into print_jobs
        (tenant_id, order_id, device_id, copy_label, bon_type, revision, idempotency_key, status, triggered_by)
      values
        (${tenantId}, ${orderId}, ${printer}, ${copy}, ${BON_TYPE}, ${order.current_revision},
         ${idempotencyKey}, 'queued', ${trigger})
      on conflict do nothing
    `);
  }
  return null;
}

type JobAlias = ReturnType<typeof sql>;

// Auf Papier zaehlt auch ein zurueckgezogener Auftrag: Der Drucker hatte ihn geholt, nur die Bestaetigung fehlt.
function livesOrOnPaper(job: JobAlias): JobAlias {
  return sql`(${onPaper(job)}
    or (${job}.status <> 'withdrawn' and not ${waitsAtRevokedPrinter(job)}))`;
}

function waitsAtRevokedPrinter(job: JobAlias): JobAlias {
  return sql`(${job}.status = 'queued' and not ${onActivePrinter(job)})`;
}

// `exists`: Ein Erstdruck lebt oder ist auf Papier. `strandedCopies`: Exemplare, die an einem widerrufenen Drucker warten.
async function readFirstPrints(
  tx: Tx,
  tenantId: string,
  orderId: string,
): Promise<{ readonly exists: boolean; readonly strandedCopies: readonly string[] }> {
  const res = await tx.execute<{ copy_label: string; lives: boolean; stranded: boolean }>(sql`
    select p.copy_label, ${livesOrOnPaper(sql`p`)} as lives, ${waitsAtRevokedPrinter(sql`p`)} as stranded
      from print_jobs p
     where p.tenant_id = ${tenantId} and p.order_id = ${orderId} and p.bon_type = ${BON_TYPE}
  `);
  return {
    exists: res.rows.some((job) => job.lives),
    strandedCopies: res.rows.filter((job) => job.stranded).map((job) => job.copy_label),
  };
}

// Nur wartende Auftraege, und nie einer, den gerade ein Abholen haelt (wie `followOrderType`).
async function withdrawStrandedFirstPrints(
  tx: Tx,
  tenantId: string,
  orderId: string,
): Promise<void> {
  await tx.execute(sql`
    update print_jobs
       set status = 'withdrawn'
     where tenant_id = ${tenantId}
       and id in (
         select id from print_jobs w
          where w.tenant_id = ${tenantId} and w.order_id = ${orderId} and w.bon_type = ${BON_TYPE}
            and ${waitsAtRevokedPrinter(sql`w`)}
            for update skip locked
       )
  `);
}

// Eine quittiert angelegte Bestellung hat kein `order.acknowledged`: Ein weiteres Quittieren schreibt nichts.
async function acknowledgedAfterCreation(
  tx: Tx,
  tenantId: string,
  orderId: string,
): Promise<boolean> {
  const res = await tx.execute<{ found: boolean }>(sql`
    select exists (
      select 1 from order_events
       where tenant_id = ${tenantId} and order_id = ${orderId} and type = 'order.acknowledged'
    ) as found
  `);
  return res.rows[0]?.found === true;
}

// Nachdruck eines Exemplars (FA-06 4d): Das Personal hat ihn ausdruecklich gewuenscht, der Kern hat den Wunsch als
// `order.reprinted` protokolliert. Der Auftrag geht an den ältesten aktiven Drucker, nach derselben Wahl wie der
// Erstdruck beim Anlegen — nicht zwingend an das Gerät, das den Erstdruck holte. Der Schlüssel hängt am Ereignis:
// Eine erneute Zustellung legt keinen zweiten Auftrag an und warnt nicht, zwei Tipps legen zwei an. Entfällt der Wunsch
// — Bestellung inzwischen storniert, kein aktiver Drucker, für das Exemplar schon ein Auftrag eines anderen Ursprungs
// offen —, bleibt eine Warnzeile, statt zu werfen: Ein Wurf ließe die Zustellung scheitern und hielte alle jüngeren
// Ereignisse der Bestellung an (ADR 0056 Punkt 2). Ein Auftrag des Exemplars, der an einem aktiven Drucker wartet oder
// dort frisch abgeholt ist, druckt ohnehin; jeder andere offene weicht (`withdrawStaleCopyJob`, dieselbe Regel wie beim
// geänderten Bon). Wie dort geht nur ein Wunsch ohne aktiven Drucker zusätzlich an `onSkipped`.
export async function queueReprintJob(
  tx: Tx,
  event: DispatchedEvent,
  hooks: PrintHooks = {},
): Promise<void> {
  if (event.order_id === null) return;
  // Der Kern schreibt die Payload mit demselben Schema; passt sie nicht, ist eine Invariante verletzt.
  const { copy_label: copyLabel } = OrderReprintedPayloadSchema.parse(event.payload);
  const copy: OrderCopy = { tenantId: event.tenant_id, orderId: event.order_id, copyLabel };
  const idempotencyKey = `${REPRINT}:${event.id}`;
  // Gleich in welchem Zustand der eigene Auftrag ist: Der Wunsch ging nicht verloren.
  if (await hasJobWithKey(tx, copy.tenantId, idempotencyKey)) return;

  const orders = await tx.execute<{ current_revision: number; status: string }>(sql`
    select current_revision, status
      from orders
     where tenant_id = ${copy.tenantId} and id = ${copy.orderId}
  `);
  const order = orders.rows[0];
  if (order === undefined) throw new Error('printing: order of order.reprinted not found');

  const now = (hooks.now ?? (() => new Date()))();
  const skipped = await reprintOutcome(tx, copy, order, idempotencyKey, now);
  if (skipped === 'queued') return;
  warnReprintSkipped(skipped, {
    tenant_id: copy.tenantId,
    order_id: copy.orderId,
    event_id: event.id,
    copy_label: copyLabel,
  });
  // Zuletzt, nach allem Schreiben des Handlers (siehe `queueChangedBonJobs`).
  if (skipped === 'no_printer') {
    hooks.onSkipped?.({
      reason: skipped,
      tenantId: copy.tenantId,
      orderId: copy.orderId,
      eventId: event.id,
      copyLabel,
    });
  }
}

// Ein Storno bekommt keinen Bon (ADR 0009), auch keinen Nachdruck, der vor dem Storno gewuenscht wurde.
async function reprintOutcome(
  tx: Tx,
  copy: OrderCopy,
  order: { readonly current_revision: number; readonly status: string },
  idempotencyKey: string,
  now: Date,
): Promise<'queued' | ReprintSkipReason> {
  if (OrderStatusSchema.parse(order.status) === 'cancelled') return 'order_cancelled';
  const printer = await oldestActivePrinter(tx, copy.tenantId);
  if (printer === undefined) return 'no_printer';
  if (!(await withdrawStaleCopyJob(tx, copy, now))) return 'open_copy_job';
  return insertManualJob(tx, copy, printer, order.current_revision, idempotencyKey, REPRINT);
}

// Fuer eine Route, die vorab sagen will, ob ein Nachdruck ueberhaupt gedruckt wuerde: dieselbe Wahl wie die Handler.
export async function hasActivePrinter(
  tx: Tx,
  scope: { readonly tenantId: string },
): Promise<boolean> {
  return (await oldestActivePrinter(tx, scope.tenantId)) !== undefined;
}

async function hasJobWithKey(tx: Tx, tenantId: string, idempotencyKey: string): Promise<boolean> {
  const res = await tx.execute<{ found: boolean }>(sql`
    select exists (
      select 1 from print_jobs where tenant_id = ${tenantId} and idempotency_key = ${idempotencyKey}
    ) as found
  `);
  return res.rows[0]?.found === true;
}

// Der aelteste nicht widerrufene Drucker; bei gleicher Zeit entscheidet die ID, damit die Wahl stabil bleibt.
async function oldestActivePrinter(tx: Tx, tenantId: string): Promise<string | undefined> {
  const printers = await tx.execute<{ id: string }>(sql`
    select id
      from devices
     where tenant_id = ${tenantId} and kind = 'printer' and revoked_at is null
     order by created_at, id
     limit 1
  `);
  return printers.rows[0]?.id;
}

// Die Vorab-Pruefung sieht keinen Auftrag, den eine andere Transaktion gerade anlegt; dann wartet das Einfuegen am
// Index und scheitert nach deren Commit. Der eigene Savepoint nimmt nur diesen Versuch zurueck, die Transaktion des
// Verteilers bleibt benutzbar. Ein schon angelegter Auftrag desselben Ereignisses bleibt still stehen.
async function insertManualJob(
  tx: Tx,
  copy: OrderCopy,
  printer: string,
  revision: number,
  idempotencyKey: string,
  bonType: typeof REPRINT | typeof CHANGED,
): Promise<'queued' | 'open_copy_job'> {
  try {
    await tx.transaction(async (sp) => {
      await sp.execute(sql`
        insert into print_jobs
          (tenant_id, order_id, device_id, copy_label, bon_type, revision, idempotency_key, status, triggered_by)
        values
          (${copy.tenantId}, ${copy.orderId}, ${printer}, ${copy.copyLabel}, ${bonType}, ${revision},
           ${idempotencyKey}, 'queued', ${MANUAL})
        on conflict (tenant_id, idempotency_key) do nothing
      `);
    });
    return 'queued';
  } catch (error) {
    const { code, constraint } = pgError(error);
    if (code === UNIQUE_VIOLATION && constraint === OPEN_COPY_UNIQUE) return 'open_copy_job';
    throw error;
  }
}

// Artwechsel vor dem ersten Druck (ADR 0008, FA-06): Solange kein Exemplar abgeholt oder gedruckt ist, folgen die
// Erstdrucke der heutigen Bestellart — wartende Exemplare, die nicht mehr passen, werden zurückgezogen, fehlende der
// neuen Art angelegt. Ein Erstdruck zeigt ohnehin den heutigen Stand. Ist schon etwas auf Papier, druckt nichts von
// selbst; der geänderte Bon wird nur angeboten (FA-11). Ein nicht quittierter Erstdruck ist ein Notdruck, auch der
// Ersatz trägt dessen Auslöser. Gab es nie einen Erstdruck (weder quittiert noch Notdruck, oder kein Drucker
// zu dieser Zeit), entsteht auch jetzt keiner. Bleibt die Art gleich, ändert sich nichts. Der Schlüssel hängt am
// Ereignis: Eine erneute Zustellung legt nichts doppelt an, ein Hin und Her der Art legt je Wechsel neu an. Der
// Teil-Index `print_jobs_open_copy_uq` hält dabei höchstens einen offenen Auftrag je Exemplar. Die Bestellzeile wird
// nicht gesperrt (Reihenfolge Auftrag vor Bestellung, wie beim Storno). Kein Ereignis: Die Änderung ist das Protokoll.
// Auf Papier ist, was der Drucker vor dieser Änderung abgeholt hat (`onPaper`): Auch nach verlorener Bestätigung kann
// der Bon in der Küche liegen, dann druckt nichts von selbst. „Vor“ misst das beim Abholen gemerkte Ereignis (Migration
// 0052), bei älteren Aufträgen die Abholzeit gegen die Zeit des Ereignisses: Wurde zwischen der Änderung und ihrer
// Zustellung abgeholt, zeigt dieser Bon schon die neue Art, und fehlende Exemplare kommen noch dazu. Ein mit „nochmal“
// zurückgegebener oder gescheiterter Auftrag ist kein Papier. Ein gescheiterter Erstdruck zählt als Erstdruck: Die
// Bestellung ging an den Drucker, die fehlenden Exemplare der neuen Art kommen dazu; den gescheiterten selbst legt der
// Wechsel nicht still neu an, das bleibt dem Nachdruck. Zurückgezogen werden nur wartende Aufträge, und nie einer, den
// gerade ein Abholen hält (`skip locked`): Das Abholen fragt vorher die Bestellung und zieht ihn selbst zurück. Ein
// wartender Auftrag an einem widerrufenen Drucker lebt nicht — er druckt nie: Er weicht wie ein unpassender, und das
// Exemplar geht an den aktiven Drucker.
export async function followOrderType(tx: Tx, event: DispatchedEvent): Promise<void> {
  if (event.order_id === null) return;
  const tenantId = event.tenant_id;
  const orderId = event.order_id;
  const orders = await tx.execute<OrderRow>(sql`
    select order_type, current_revision, acknowledged, status
      from orders
     where tenant_id = ${tenantId} and id = ${orderId}
  `);
  const order = orders.rows[0];
  if (order === undefined) throw new Error('printing: order of order.amended not found');
  if (OrderStatusSchema.parse(order.status) === 'cancelled') return;
  const copies = receiptCopies(OrderTypeSchema.parse(order.order_type));

  const state = await tx.execute<{ first_print: boolean; on_paper: boolean }>(sql`
    select
      exists (
        select 1 from print_jobs
         where tenant_id = ${tenantId} and order_id = ${orderId} and bon_type = ${BON_TYPE}
      ) as first_print,
      exists (
        select 1 from print_jobs p
         where tenant_id = ${tenantId} and order_id = ${orderId} and ${onPaper(sql`p`)}
           and coalesce(rendered_event_seq < ${event.seq}::bigint,
                        fetched_at <= ${event.occurred_at}::timestamptz)
      ) as on_paper
  `);
  const row = state.rows[0];
  if (row?.first_print !== true || row.on_paper) return;

  await tx.execute(sql`
    update print_jobs
       set status = 'withdrawn'
     where tenant_id = ${tenantId}
       and id in (
         select id from print_jobs w
          where w.tenant_id = ${tenantId} and w.order_id = ${orderId}
            and w.status = 'queued'
            and (w.copy_label not in (${sql.join(
              copies.map((copy) => sql`${copy}`),
              sql`, `,
            )})
              or not ${onActivePrinter(sql`w`)})
            for update skip locked
       )
  `);

  const printer = await oldestActivePrinter(tx, tenantId);
  if (printer === undefined) return;
  for (const copy of copies) {
    // Nur ein Exemplar ohne lebenden Auftrag: ein wartender bleibt, ein gescheiterter wird nicht still neu gedruckt.
    await tx.execute(sql`
      insert into print_jobs
        (tenant_id, order_id, device_id, copy_label, bon_type, revision, idempotency_key, status, triggered_by)
      select ${tenantId}, ${orderId}, ${printer}, ${copy}, ${BON_TYPE}, ${order.current_revision},
             ${`${BON_TYPE}:${event.id}:${copy}`}, 'queued', ${order.acknowledged ? TRIGGER : TIMEOUT}
       where not exists (
         select 1 from print_jobs
          where tenant_id = ${tenantId} and order_id = ${orderId} and copy_label = ${copy}
            and status <> 'withdrawn'
       )
      on conflict do nothing
    `);
  }
}

// Ein geänderter Bon oder Nachdruck, der mangels aktivem Drucker entfiel, je Ereignis einmal (das erste betroffene
// Exemplar); nur Kennungen und der feste Grund (Regel 8).
export interface PrintSkip {
  readonly reason: 'no_printer';
  readonly tenantId: string;
  readonly orderId: string;
  readonly eventId: string;
  readonly copyLabel: PrintCopyLabel;
}

// Geänderter Bon auf Wunsch des Personals (FA-06 4e, FA-11): Der Kern hat den Tipp als `order.changed_bon_requested`
// protokolliert; je Exemplar der heutigen Bestellart entsteht ein Auftrag `changed` an den ältesten aktiven Drucker,
// nach derselben Wahl wie der Erstdruck. Gegen welche Fassung er markiert, entscheidet das Abholen. Der Schlüssel hängt
// am Ereignis und am Exemplar: Eine erneute Zustellung legt nichts doppelt an. Ein Auftrag des Exemplars, der wartet
// oder frisch abgeholt ist, druckt ohnehin den heutigen Stand: Das Exemplar entfällt still (Warnzeile, keine Meldung).
// Ein vor längerer Zeit abgeholter, nie bestätigter Auftrag hält es nicht (`freshlyFetched`, dieselbe Regel wie die
// Vorab-Prüfung der Route): Er wird zurückgezogen, der geänderte angelegt. Entfällt ein Exemplar aus anderem Grund —
// Bestellung storniert oder beendet —, bleibt die Warnzeile; das ist keine Störung. Fehlt ein aktiver Drucker, glaubt
// die Annahme sonst, der Fahrer bekomme den neuen Bon: Das geht je Ereignis einmal zusätzlich an `onSkipped` (der
// Server reicht es an den Meldeweg, ADR 0060). Gemeldet wird erst nach allem Schreiben des Handlers. Rollt danach die
// Transaktion des Verteilers zurück, stellt er das Ereignis erneut zu, und die Meldung kommt womöglich zweimal; das
// wird hingenommen, sie trägt nur Kennungen.
export async function queueChangedBonJobs(
  tx: Tx,
  event: DispatchedEvent,
  hooks: PrintHooks = {},
): Promise<void> {
  if (event.order_id === null) return;
  // Der Kern schreibt die Payload mit demselben Schema; passt sie nicht, ist eine Invariante verletzt.
  const payload = OrderChangedBonRequestedPayloadSchema.parse(event.payload);
  const tenantId = event.tenant_id;
  const orderId = event.order_id;
  const orders = await tx.execute<{ order_type: string; current_revision: number; status: string }>(
    sql`
      select order_type, current_revision, status
        from orders
       where tenant_id = ${tenantId} and id = ${orderId}
    `,
  );
  const order = orders.rows[0];
  if (order === undefined)
    throw new Error('printing: order of order.changed_bon_requested not found');

  const now = (hooks.now ?? (() => new Date()))();
  let skipped: PrintSkip | null = null;
  for (const copyLabel of receiptCopies(OrderTypeSchema.parse(order.order_type))) {
    if (payload.only_copy !== undefined && copyLabel !== payload.only_copy) continue;
    const copy: OrderCopy = { tenantId, orderId, copyLabel };
    const idempotencyKey = `${CHANGED}:${event.id}:${copyLabel}`;
    if (await hasJobWithKey(tx, tenantId, idempotencyKey)) continue;
    const outcome = await changedBonOutcome(tx, copy, order, idempotencyKey, now);
    if (outcome === 'queued') continue;
    warnChangedBonSkipped(outcome, {
      tenant_id: tenantId,
      order_id: orderId,
      event_id: event.id,
      copy_label: copyLabel,
    });
    if (outcome === 'no_printer') {
      skipped ??= { reason: outcome, tenantId, orderId, eventId: event.id, copyLabel };
    }
  }
  if (skipped !== null) hooks.onSkipped?.(skipped);
}

// `now` bestimmt, ob ein abgeholter Auftrag noch frisch ist; der Server reicht seine Uhr herein.
export interface PrintHooks {
  readonly onSkipped?: (skip: PrintSkip) => void;
  readonly now?: () => Date;
}

// Ein erster Bon, der beim Quittieren oder beim Notdruck mangels aktivem Drucker entfiel; ohne Exemplar, weil keines
// entstand.
export type FirstBonSkip = Omit<PrintSkip, 'copyLabel'>;

export interface FirstBonHooks {
  readonly onSkipped?: (skip: FirstBonSkip) => void;
}

async function changedBonOutcome(
  tx: Tx,
  copy: OrderCopy,
  order: { readonly current_revision: number; readonly status: string },
  idempotencyKey: string,
  now: Date,
): Promise<'queued' | ChangedBonSkipReason> {
  const status = OrderStatusSchema.parse(order.status);
  if (status === 'cancelled') return 'order_cancelled';
  // Ein geänderter Bon nur für offene Bestellungen, wie der Pflicht-Hinweis.
  if (isTerminalStatus(status)) return 'order_ended';
  const printer = await oldestActivePrinter(tx, copy.tenantId);
  if (printer === undefined) return 'no_printer';
  if (!(await withdrawStaleCopyJob(tx, copy, now))) return 'open_copy_job';
  return insertManualJob(tx, copy, printer, order.current_revision, idempotencyKey, CHANGED);
}

// `false`: Ein Auftrag des Exemplars wartet an einem aktiven Drucker oder ist dort frisch abgeholt, er druckt ohnehin
// (`holdsCopy`). Ein alter abgeholter weicht und gilt als draußen; einer an einem widerrufenen Drucker weicht ebenso.
// Zurückgezogen wird nur, was beim Zurückziehen noch nicht hält: Hat ein Abholen ihn zwischen Lesen und Zurückziehen
// frisch geholt, bleibt er, sonst käme der Bon doppelt. Einen, den gerade ein Abholen hält, überspringt das
// Zurückziehen (`skip locked`, Reihenfolge Auftrag vor Bestellung). Bleibt so ein offener Auftrag stehen, ist auch das
// `false`: Ein Einfügen würde am Teil-Index auf das Ende des Abholens warten, während das Abholen womöglich auf einen
// hier schon gesperrten Auftrag wartet — so entsteht kein Zyklus, und das Exemplar entfällt mit Warnzeile.
async function withdrawStaleCopyJob(tx: Tx, copy: OrderCopy, now: Date): Promise<boolean> {
  const open = await tx.execute<{ id: string; holds: boolean }>(sql`
    select id, ${holdsCopy(sql`j`, now)} as holds
      from print_jobs j
     where tenant_id = ${copy.tenantId} and order_id = ${copy.orderId}
       and copy_label = ${copy.copyLabel} and status in ('queued', 'fetched')
  `);
  if (open.rows.some((row) => row.holds)) return false;
  let withdrawn = 0;
  for (const row of open.rows) {
    const res = await tx.execute<{ id: string }>(sql`
      update print_jobs
         set status = 'withdrawn'
       where tenant_id = ${copy.tenantId}
         and id in (
           select p.id from print_jobs p
            where p.tenant_id = ${copy.tenantId} and p.id = ${row.id}
              and p.status in ('queued', 'fetched')
              and not ${holdsCopy(sql`p`, now)}
              for update skip locked
         )
      returning id
    `);
    withdrawn += res.rows.length;
  }
  return withdrawn === open.rows.length;
}

// Storno (ADR 0009): Ein Storno bekommt keinen Bon. Was noch wartet, wird zurückgezogen; was der Drucker schon abgeholt
// oder gedruckt hat, bleibt, wie es ist — das Papier ist schon unterwegs. Die Bestellzeile wird nicht gesperrt. Einen
// Auftrag, den gerade ein Abholen hält, überspringt der Handler (`skip locked`): Das Abholen sperrt Aufträge
// nacheinander und hält sie bis zum Ende, ein Warten hier könnte sich mit ihm verklemmen. Es fragt vor dem Rendern die
// Bestellung, sieht den Storno und zieht den Auftrag selbst zurück. Eine erneute Zustellung findet nichts Wartendes
// mehr. Kein Ereignis: Der Storno selbst ist das Protokoll.
export async function withdrawQueuedPrintJobs(tx: Tx, event: DispatchedEvent): Promise<void> {
  if (event.order_id === null) return;
  await tx.execute(sql`
    update print_jobs
       set status = 'withdrawn'
     where tenant_id = ${event.tenant_id}
       and id in (
         select id from print_jobs
          where tenant_id = ${event.tenant_id} and order_id = ${event.order_id}
            and status = 'queued'
            for update skip locked
       )
  `);
}
