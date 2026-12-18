import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  ImportSheetSchema,
  type DeliverySetupSheet,
  type ImportSheet,
  type MenuImportFiles,
} from '@fluvo/schemas';
import type { StdinWait } from '../../ops/customer-folder-stream.js';

// Inhalte eines Kunden-Ordners für `pnpm onboard`, im Speicher: die Speisekarten-Vorlage aus dem Repo (eine erfundene
// „Testpizzeria") und eine erfundene `restaurant.csv`. Die Vorlage plant ohne Fehler und Hinweise und ergibt
// TEMPLATE_COUNTS.

const TEMPLATE = new URL('../../../../docs/vorlagen/speisekarte-import/', import.meta.url);

// Für den Leser von `onboard --stdin`: ein Zeitlimit, das nie abläuft, und ein Hinweis, der nirgends hingeht.
export const NO_WAIT: StdinWait = {
  notice: () => undefined,
  startTimer: () => () => undefined,
};

export const RESTAURANT_NAME = 'Testlokal Onboard (erfunden)';

export const TEMPLATE_COUNTS = {
  categories: 3,
  sizes: 4,
  items: 6,
  ingredients: 4,
  extras: 7,
  choice_groups: 2,
  choices: 5,
} as const;

// Als Zeichencode, damit das unsichtbare Zeichen im Quelltext sichtbar bleibt.
const BOM = String.fromCharCode(0xfeff);

export const bytesOf = (text: string): Uint8Array => new TextEncoder().encode(text);

// Erfundene zweite Nummer zum Durchstellen, Pflicht in restaurant.csv; sie darf in keiner Ausgabe stehen.
export const TEST_TRANSFER_PHONE = '+49 30 23125 919';

export function restaurantCsv(
  name: string = RESTAURANT_NAME,
  timezone = 'Europe/Berlin',
  cutoff = '04:00',
): Uint8Array {
  return bytesOf(
    `${BOM}Name;Zeitzone;Tagesgrenze;Durchstellnummer\r\n${name};${timezone};${cutoff};${TEST_TRANSFER_PHONE}\r\n`,
  );
}

// Erfundene Adresse und Telefon des Restaurants; keiner der Werte darf in einer Ausgabe stehen. Die PLZ enthält keine
// Null, weil die erfundenen Tenant-IDs der Tests lange Nullfolgen tragen und auf stdout stehen.
export const TEST_CONTACT = {
  street_line: 'Teststraße 1',
  postal_code: '99999',
  city: 'Testhausen',
  phone: '+49 30 23125 000',
} as const;

type ContactCells = Readonly<Record<keyof typeof TEST_CONTACT, string>>;

// restaurant.csv mit den vier Kontaktspalten hinter den drei ersten Pflichtspalten, die Durchstellnummer am Ende.
export function restaurantCsvWithContact(
  contact: ContactCells = TEST_CONTACT,
  name: string = RESTAURANT_NAME,
  timezone = 'Europe/Berlin',
  cutoff = '04:00',
): Uint8Array {
  const header = 'Name;Zeitzone;Tagesgrenze;Straße und Hausnummer;PLZ;Ort;Telefon;Durchstellnummer';
  const row = [
    name,
    timezone,
    cutoff,
    contact.street_line,
    contact.postal_code,
    contact.city,
    contact.phone,
    TEST_TRANSFER_PHONE,
  ].join(';');
  return bytesOf(`${BOM}${header}\r\n${row}\r\n`);
}

// Lieferzonen und Öffnungszeiten der Vorlage: drei erfundene Orte (einer ohne Lieferzeit), Montag bis Freitag zwei
// Fenster, Samstag eines, Sonntag Ruhetag.
export const TEMPLATE_DELIVERY_COUNTS = {
  zones: 3,
  zones_without_time: 1,
  open_days: 6,
  windows: 11,
} as const;

// Die zwei freiwilligen Dateien der Vorlage für Lieferzonen und Öffnungszeiten.
export function deliverySetupFiles(): Readonly<Record<DeliverySetupSheet, Uint8Array>> {
  return {
    'lieferzonen.csv': bytesOf(templateText('lieferzonen.csv')),
    'oeffnungszeiten.csv': bytesOf(templateText('oeffnungszeiten.csv')),
  };
}

export function templateText(sheet: ImportSheet | DeliverySetupSheet): string {
  return readFileSync(fileURLToPath(new URL(sheet, TEMPLATE)), 'utf8');
}

// Die vier Kartendateien der Vorlage, auf Wunsch einzelne durch eigene Bytes ersetzt.
export function menuFiles(
  overrides: Partial<Record<ImportSheet, Uint8Array>> = {},
): MenuImportFiles {
  return Object.fromEntries(
    ImportSheetSchema.options.map((sheet) => [
      sheet,
      overrides[sheet] ?? bytesOf(templateText(sheet)),
    ]),
  );
}

// gerichte.csv der Vorlage mit einer ersetzten Stelle; scheitert laut, wenn es die Stelle nicht (mehr) gibt.
export function itemsWith(search: string, replacement: string): Uint8Array {
  const text = templateText('gerichte.csv');
  if (!text.includes(search)) throw new Error('Testaufbau: Stelle in der Vorlage fehlt');
  return bytesOf(text.replace(search, replacement));
}
