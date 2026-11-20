import type { CustomerDataEntry, CustomerDataOrder, CustomerDataReport } from '@fluvo/schemas';
import { ORDER_TYPE_LABEL } from '../orders/format';

// Anzeige und Datei der Auskunft (ADR 0066, Entscheidung vom 2026-11-19): nur Kundendaten, dazu je Bestellung Nummer,
// Zeitpunkt und Art. Reine Formatierung dessen, was der Server liefert; Zeiten in der Zeitzone des Restaurants.

const WEEKDAY = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'] as const;

interface LocalParts {
  readonly year: string;
  readonly month: string;
  readonly day: string;
  readonly hour: string;
  readonly minute: string;
}

function partsOf(iso: string, timezone: string): LocalParts {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(iso));
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? '';
  return {
    year: get('year'),
    month: get('month'),
    day: get('day'),
    hour: get('hour'),
    minute: get('minute'),
  };
}

// Kalendertag im Restaurant, `YYYY-MM-DD`.
export function localDate(iso: string, timezone: string): string {
  const p = partsOf(iso, timezone);
  return `${p.year}-${p.month}-${p.day}`;
}

export function localTime(iso: string, timezone: string): string {
  const p = partsOf(iso, timezone);
  return `${p.hour}:${p.minute}`;
}

// „Fr 16.10.2026“.
export function formatDay(iso: string, timezone: string): string {
  const p = partsOf(iso, timezone);
  const weekday =
    WEEKDAY[new Date(Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day))).getUTCDay()];
  return `${weekday ?? ''} ${p.day}.${p.month}.${p.year}`;
}

export function countText(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

interface AddressParts {
  readonly street: string | null;
  readonly house_number: string | null;
  readonly floor: string | null;
  readonly postal_code: string | null;
  readonly city_district: string | null;
}

// „Musterstraße 12, 2. OG, 99901 Ortsteil“; was fehlt, fällt weg. `null`, wenn gar nichts da ist.
export function addressLine(address: AddressParts): string | null {
  const parts = [
    [address.street, address.house_number].filter((part) => part !== null).join(' '),
    address.floor ?? '',
    [address.postal_code, address.city_district].filter((part) => part !== null).join(' '),
  ].filter((part) => part !== '');
  return parts.length === 0 ? null : parts.join(', ');
}

export function entryAddress(entry: CustomerDataEntry): string | null {
  return addressLine(entry);
}

export function orderAddress(order: CustomerDataOrder): string | null {
  return addressLine({
    street: order.delivery_street,
    house_number: order.delivery_house_number,
    floor: order.delivery_floor,
    postal_code: order.delivery_postal_code,
    city_district: order.delivery_city_district,
  });
}

// Die Datei nennt nie eine Person, nur den Tag.
export function exportFileName(now: Date, timezone: string): string {
  return `auskunft-kundendaten-${localDate(now.toISOString(), timezone)}.json`;
}

function addressObject(address: AddressParts) {
  return {
    strasse: address.street,
    hausnummer: address.house_number,
    postleitzahl: address.postal_code,
    ort: address.city_district,
    stockwerk: address.floor,
  };
}

// Maschinenlesbare Auskunft (Art. 15 DSGVO, ADR 0066 Abschnitt 5): dieselben Angaben wie die Anzeige.
export function exportText(input: {
  readonly report: CustomerDataReport;
  readonly by: 'phone' | 'order_number';
  readonly restaurantName: string;
  readonly now: Date;
  readonly timezone: string;
}): string {
  const { report, timezone } = input;
  const entry = report.customer;
  const data = {
    art: 'Auskunft über gespeicherte Kundendaten (Art. 15 DSGVO)',
    restaurant: input.restaurantName,
    erstellt: input.now.toISOString(),
    gesucht_nach: input.by === 'phone' ? 'Rufnummer' : 'Bestellnummer',
    kundeneintrag:
      entry === null
        ? null
        : {
            name: entry.name,
            rufnummer: entry.phone_display,
            adresse: addressObject(entry),
            gemerkt_seit: localDate(entry.created_at, timezone),
            letzte_bestellung:
              entry.last_order_at === null ? null : localDate(entry.last_order_at, timezone),
          },
    bestellungen: report.orders.map((order) => ({
      bestellnummer: order.order_number,
      datum: localDate(order.created_at, timezone),
      uhrzeit: localTime(order.created_at, timezone),
      art: ORDER_TYPE_LABEL[order.order_type],
      name: order.contact_name,
      rufnummer: order.contact_phone,
      adresse:
        orderAddress(order) === null
          ? null
          : addressObject({
              street: order.delivery_street,
              house_number: order.delivery_house_number,
              floor: order.delivery_floor,
              postal_code: order.delivery_postal_code,
              city_district: order.delivery_city_district,
            }),
      notiz: order.note,
      grund_des_abbruchs: order.end_reason_note,
      notizen_zu_positionen: order.position_notes,
    })),
    hinweis:
      'Belege (Datum, Gerichte, Beträge) werden 10 Jahre aufbewahrt und sind nicht Teil der Löschung.',
  };
  return JSON.stringify(data, null, 2);
}

// Speichert die Datei im Browser: ein Link mit `download`, sofort wieder entfernt; die Adresse des Inhalts gilt nur
// für diesen einen Klick.
export function saveFileInBrowser(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
