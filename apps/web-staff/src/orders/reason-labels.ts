import type { OrderEndReasonCode } from '@fluvo/schemas';

// Grund-Codes als deutscher Text. Im Ereignis steht nur der Code; die Annahme liest den Text. Wortlaut
// nach den Grundlisten des Prototyps (shared/data.js). `Record` über die Schema-Union der Grund-Codes:
// fehlt eine Variante, meldet es der Typprüfer; der Test prüft es zusätzlich gegen die Zod-Union.
export const REASON_LABEL: Readonly<Record<OrderEndReasonCode, string>> = {
  nicht_abgeholt: 'Nicht abgeholt',
  nicht_zustellbar: 'Nicht zustellbar',
  annahme_verweigert: 'Kunde verweigert Annahme oder Zahlung',
  kunde_abgesagt: 'Kunde hat abgesagt',
  fehleingabe: 'Fehleingabe oder doppelt angelegt',
  artikel_nicht_lieferbar: 'Artikel nicht lieferbar',
  restaurant_kann_nicht_liefern: 'Restaurant kann nicht liefern',
  reklamation: 'Reklamation',
  sonstiges: 'Sonstiges',
};
