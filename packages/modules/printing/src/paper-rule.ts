import { sql } from '@fluvo/db';
import { TERMINAL_STATES, isTerminalStatus, type OrderStatus } from '@fluvo/schemas';
import { JOB_WAITING_AFTER_MS } from './printer-health.js';

type SqlFragment = ReturnType<typeof sql>;

// Die Regeln, an denen Pflicht-Hinweis, Bereitschaft, Storno-Satz, Artwechsel, Druckstand nach dem Ändern, geänderter
// Bon und Nachdruck gleich messen. Jede nimmt den Namen, unter dem `print_jobs` in der Abfrage steht (`sql\`j\``), und
// gibt ein Bruchstück, das nur dessen Spalten liest.

// Auf Papier ist ein Bon, den der Drucker abgeholt hat — gleich, ob die Bestätigung kam oder verloren ging, denn der
// Bon kann in der Küche liegen. Nicht auf Papier ist er, wenn der Drucker ihn mit „nochmal“ zurückgab (das Abholen
// ist dann vergessen) oder als gescheitert meldete.
export function onPaper(job: SqlFragment): SqlFragment {
  return sql`(${job}.fetched_at is not null and ${job}.status <> 'failed')`;
}

// Ein abgeholter, unbestätigter Bon hält ein Exemplar nur, solange der Druckzustand ihn als frisch abgeholt führt
// (`JOB_WAITING_AFTER_MS`): Dann druckt der Drucker womöglich gerade, ein zweiter Bon käme doppelt. Danach ist der
// Drucker womöglich fort, und „belegt“ hielte für immer; der alte Auftrag gilt als draußen und weicht einem neuen.
export function freshlyFetched(job: SqlFragment, now: Date): SqlFragment {
  const since = new Date(now.getTime() - JOB_WAITING_AFTER_MS).toISOString();
  return sql`(${job}.status = 'fetched' and ${job}.fetched_at > ${since}::timestamptz)`;
}

// Der Auftrag liegt bei einem Drucker, der nicht widerrufen ist. Ein widerrufener druckt nichts mehr: Was dort wartet,
// wartet umsonst und hält kein Exemplar.
export function onActivePrinter(job: SqlFragment): SqlFragment {
  return sql`exists (
    select 1 from devices dv
     where dv.tenant_id = ${job}.tenant_id and dv.id = ${job}.device_id and dv.revoked_at is null
  )`;
}

// Der Auftrag wartet an einem aktiven Drucker auf das Abholen.
export function waitingOnActivePrinter(job: SqlFragment): SqlFragment {
  return sql`(${job}.status = 'queued' and ${onActivePrinter(job)})`;
}

// Ob die Bestellung einen Bon dieser Art noch will: Ein Storno bekommt keinen (ADR 0009). Ist sie beendet, kommt nur
// noch ein bewusst angeforderter Nachdruck; jeder andere Bon ließe die Küche kochen, was schon übergeben oder geliefert
// ist. Rückzug, Abfrage und Abholen messen daran, das Abholen an der gesperrten Bestellung (`orderWantsBon`), die
// anderen in der Abfrage (`wantedByOrder`). Beide sagen dasselbe und ändern sich nur zusammen.
export function orderWantsBon(status: OrderStatus, bonType: string): boolean {
  if (status === 'cancelled') return false;
  return bonType === 'reprint' || !isTerminalStatus(status);
}

export function wantedByOrder(job: SqlFragment): SqlFragment {
  return sql`not exists (
    select 1 from orders ord
     where ord.tenant_id = ${job}.tenant_id and ord.id = ${job}.order_id
       and (ord.status = 'cancelled'
         or (ord.status in ${[...TERMINAL_STATES]} and ${job}.bon_type <> 'reprint'))
  )`;
}

// Der Auftrag hält sein Exemplar: Er wartet an einem aktiven Drucker und die Bestellung will ihn noch, oder er ist dort
// frisch abgeholt. Ein zweiter Bon desselben Exemplars käme dann doppelt; jeder andere offene Auftrag weicht.
export function holdsCopy(job: SqlFragment, now: Date): SqlFragment {
  return sql`(((${job}.status = 'queued' and ${wantedByOrder(job)}) or ${freshlyFetched(job, now)})
    and ${onActivePrinter(job)})`;
}
