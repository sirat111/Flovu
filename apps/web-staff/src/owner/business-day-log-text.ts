import type { OwnerLogChange, ReopenReason } from '@fluvo/schemas';
import { formatBusinessDay } from '../orders/format';

// Tagesabschluss und Wieder-Öffnen (ADR 0082) in Worten, für das Protokoll und die Rückfrage vor dem Öffnen.

// Im Ereignis steht nur der Code. `Record` über die Schema-Union: Fehlt ein Grund, meldet es der Typprüfer.
export const REOPEN_REASON_LABEL: Readonly<Record<ReopenReason, string>> = {
  closed_by_mistake: 'Aus Versehen abgeschlossen',
  more_orders: 'Es kommen noch Bestellungen',
  correction: 'Eine Bestellung muss korrigiert werden',
  other: 'Anderer Grund',
};

export type BusinessDayChange = Extract<
  OwnerLogChange,
  { readonly type: `business_day.${string}` }
>;

export function isBusinessDayChange(change: OwnerLogChange): change is BusinessDayChange {
  return change.type.startsWith('business_day.');
}

export function businessDayLogText(change: BusinessDayChange): string {
  const day = `Geschäftstag ${formatBusinessDay(change.business_date)}`;
  switch (change.type) {
    case 'business_day.closed':
      return `${day} abgeschlossen`;
    case 'business_day.reopened':
      return `${day} wieder geöffnet: ${REOPEN_REASON_LABEL[change.reason]}`;
  }
}
