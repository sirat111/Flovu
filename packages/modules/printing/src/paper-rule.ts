import { sql } from '@fluvo/db';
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

// Der Auftrag hält sein Exemplar: Er wartet an einem aktiven Drucker oder ist dort frisch abgeholt. Ein zweiter Bon
// desselben Exemplars käme dann doppelt; jeder andere offene Auftrag weicht.
export function holdsCopy(job: SqlFragment, now: Date): SqlFragment {
  return sql`((${job}.status = 'queued' or ${freshlyFetched(job, now)}) and ${onActivePrinter(job)})`;
}
