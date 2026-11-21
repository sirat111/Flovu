import type { DeliveryZonesImportPlan, OpeningHoursImportPlan } from '@fluvo/schemas';

// Erfundene Pläne für die Einrichtung von Lieferzonen und Öffnungszeiten, in der Form, die die reinen Planer aus
// `lieferzonen.csv` und `oeffnungszeiten.csv` liefern. Zeile 1 ist die Kopfzeile, Daten beginnen in Zeile 2.

type PlannedZone = DeliveryZonesImportPlan['zones'][number];
type PlannedDay = OpeningHoursImportPlan['days'][number];
type PlannedWindow = PlannedDay['windows'][number];

export function zoneAt(
  row: number,
  name: string,
  overrides: Partial<Omit<PlannedZone, 'source' | 'name'>> = {},
): PlannedZone {
  return {
    name,
    postal_code: '01067',
    min_order_cents: 1500,
    delivery_fee_cents: 250,
    delivery_time_minutes: 45,
    ...overrides,
    source: { sheet: 'lieferzonen.csv', row },
  };
}

// Drei Zonen, zwei davon mit derselben PLZ, eine ohne Lieferzeit.
export function zonesPlan(): DeliveryZonesImportPlan {
  return {
    zones: [
      zoneAt(2, 'Musterdorf'),
      zoneAt(3, 'Beispielhausen', {
        postal_code: '01069',
        min_order_cents: 2000,
        delivery_fee_cents: 0,
        delivery_time_minutes: null,
      }),
      zoneAt(4, 'Testhausen Nord', {
        min_order_cents: 1200,
        delivery_fee_cents: 150,
        delivery_time_minutes: 30,
      }),
    ],
  };
}

export const ZONES_COUNTS = { zones: 3, zones_without_time: 1 } as const;

export function windowAt(row: number, open: string, close: string): PlannedWindow {
  return { open, close, source: { sheet: 'oeffnungszeiten.csv', row } };
}

// Sieben Tage, 0 = Sonntag; fehlt ein Wochentag in `windows`, ist er Ruhetag.
export function week(
  windows: Partial<Record<number, PlannedDay['windows']>>,
): OpeningHoursImportPlan {
  return {
    days: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, windows: windows[weekday] ?? [] })),
  };
}

// Sonntag und Mittwoch Ruhetag, Montag zwei Fenster, Freitag über Mitternacht (Tagesgrenze 04:00 liegt nicht darin).
export function hoursPlan(): OpeningHoursImportPlan {
  return week({
    1: [windowAt(2, '11:00', '14:00'), windowAt(3, '17:00', '22:00')],
    2: [windowAt(4, '17:00', '23:30')],
    4: [windowAt(5, '11:00', '22:00')],
    5: [windowAt(6, '17:00', '01:00')],
    6: [windowAt(7, '12:00', '00:00')],
  });
}

export const HOURS_COUNTS = { open_days: 5, windows: 6 } as const;
export const OPEN_WEEKDAYS = [1, 2, 4, 5, 6] as const;

export const NO_ZONES_COUNTS = { zones: 0, zones_without_time: 0 } as const;
export const NO_HOURS_COUNTS = { open_days: 0, windows: 0 } as const;
