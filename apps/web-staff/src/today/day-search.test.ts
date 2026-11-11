import { describe, expect, it } from 'vitest';
import type {
  DayOrderListItem,
  DayOrdersResponse,
  IncompleteOrderListItem,
  OrderListAddress,
} from '@fluvo/schemas';
import { matchesLocalSearch, phoneSuffixOf, searchDay } from './day-search';

// Suchregeln der Seite „Heute“, rein und ohne Server: Nummer, Name und die Adresszeile (Straße,
// Hausnummer, Ortsteil) werden in der App über die Tagesliste durchsucht, mit derselben Normalisierung
// wie überall (`normalizeSearchText`: NFC, Kleinschreibung, ß→ss, Leerzeichen zusammengefasst). PLZ,
// Etage und Notiz gehören nicht dazu — sie stehen nicht einmal in der Listenzeile. Nur ein Begriff aus
// Ziffern (mit Leer- und Trennzeichen) ab 3 Ziffern wird zusätzlich als Ende der Rufnummer an den
// Server gegeben; `phoneSuffixOf` liefert dafür die Ziffernfolge. Erfundene Testdaten.

function order(overrides: {
  readonly order_number?: string;
  readonly contact_name?: string | null;
  readonly delivery_address?: OrderListAddress | null;
}): DayOrderListItem {
  const address = overrides.delivery_address ?? null;
  return {
    id: '0d1d0d1d-0d1d-4d1d-8d1d-0d1d0d1d0d01',
    order_number: overrides.order_number ?? '4711',
    order_type: address === null ? 'pickup' : 'delivery',
    channel: 'manual',
    acknowledged: true,
    is_preorder: false,
    business_date: '2026-10-06',
    received_at: '2026-10-06T16:00:00.000Z',
    due_at: null,
    contact_name: overrides.contact_name === undefined ? null : overrides.contact_name,
    total_cents: 1500,
    manual_total: false,
    delivery_address_pending: false,
    delivery_address: address,
    status: 'received',
    ended_at: null,
    reason_code: null,
  };
}

const ERIKA = order({
  order_number: '1042',
  contact_name: 'Erika Beispiel (erfunden)',
  delivery_address: {
    street: 'Hauptstraße (erfunden)',
    house_number: '12a',
    city_district: 'Nordviertel (erfunden)',
  },
});

describe('matchesLocalSearch: Nummer', () => {
  it('findet die Bestellnummer auch als Teil', () => {
    expect(matchesLocalSearch(ERIKA, '1042')).toBe(true);
    expect(matchesLocalSearch(ERIKA, '04')).toBe(true);
    expect(matchesLocalSearch(ERIKA, '42')).toBe(true);
  });

  it('ignoriert Leerzeichen am Rand des Begriffs', () => {
    expect(matchesLocalSearch(ERIKA, '  1042 ')).toBe(true);
  });

  it('findet keine fremde Nummer', () => {
    expect(matchesLocalSearch(ERIKA, '1043')).toBe(false);
    expect(matchesLocalSearch(ERIKA, '99')).toBe(false);
  });
});

describe('matchesLocalSearch: Name', () => {
  it('findet den Namen ohne Rücksicht auf Groß- und Kleinschreibung, auch als Teil', () => {
    expect(matchesLocalSearch(ERIKA, 'erika')).toBe(true);
    expect(matchesLocalSearch(ERIKA, 'BEISPIEL')).toBe(true);
    expect(matchesLocalSearch(ERIKA, 'Erika Beispiel')).toBe(true);
    expect(matchesLocalSearch(ERIKA, 'rika bei')).toBe(true);
  });

  it('fasst mehrere Leerzeichen im Begriff zusammen', () => {
    expect(matchesLocalSearch(ERIKA, 'erika    beispiel')).toBe(true);
  });

  it('findet Umlaute unabhängig von der Unicode-Zerlegung (NFC)', () => {
    const decomposed = order({ contact_name: 'Jörg Probe (erfunden)' });
    expect(matchesLocalSearch(decomposed, 'Jörg')).toBe(true);
    const composed = order({ contact_name: 'Jörg Probe (erfunden)' });
    expect(matchesLocalSearch(composed, 'Jörg')).toBe(true);
  });

  it('findet ß und ss gegenseitig', () => {
    const name = order({ contact_name: 'Familie Groß (erfunden)' });
    expect(matchesLocalSearch(name, 'gross')).toBe(true);
    expect(matchesLocalSearch(name, 'GROSS')).toBe(true);
    const spelledSs = order({ contact_name: 'Familie Gross (erfunden)' });
    expect(matchesLocalSearch(spelledSs, 'Groß')).toBe(true);
  });

  it('übersteht eine Bestellung ohne Namen und findet dann keinen', () => {
    const nameless = order({ contact_name: null });
    expect(matchesLocalSearch(nameless, 'erika')).toBe(false);
  });

  it('findet nichts, was weder in Nummer, Name noch Adresse steht', () => {
    expect(matchesLocalSearch(ERIKA, 'xyz')).toBe(false);
    expect(matchesLocalSearch(ERIKA, 'Max Muster')).toBe(false);
  });
});

describe('matchesLocalSearch: Adresszeile', () => {
  it('findet „strasse“ in „Straße“ und „Straße“ in „strasse“', () => {
    expect(matchesLocalSearch(ERIKA, 'hauptstrasse')).toBe(true);
    expect(matchesLocalSearch(ERIKA, 'HauptSTRASSE')).toBe(true);
    const spelledSs = order({
      delivery_address: {
        street: 'Bahnhofstrasse (erfunden)',
        house_number: '3',
        city_district: null,
      },
    });
    expect(matchesLocalSearch(spelledSs, 'Bahnhofstraße')).toBe(true);
  });

  it('findet Straße und Hausnummer zusammen, wie sie in der Zeile stehen', () => {
    expect(matchesLocalSearch(ERIKA, 'Hauptstraße (erfunden) 12a')).toBe(true);
    expect(matchesLocalSearch(ERIKA, 'hauptstrasse (erfunden)   12a')).toBe(true);
    expect(matchesLocalSearch(ERIKA, '(erfunden) 12')).toBe(true);
  });

  it('findet den Ortsteil', () => {
    expect(matchesLocalSearch(ERIKA, 'nordviertel')).toBe(true);
  });

  it('findet die Hausnummer allein nur als Teil der Adresszeile', () => {
    expect(matchesLocalSearch(ERIKA, '12a')).toBe(true);
    expect(matchesLocalSearch(ERIKA, '13b')).toBe(false);
  });

  it('übersteht eine Bestellung ohne Adresse und ohne Ortsteil', () => {
    const noDistrict = order({
      delivery_address: { street: 'Musterweg (erfunden)', house_number: '7', city_district: null },
    });
    expect(matchesLocalSearch(noDistrict, 'musterweg')).toBe(true);
    expect(matchesLocalSearch(noDistrict, 'nordviertel')).toBe(false);
    expect(matchesLocalSearch(order({}), 'musterweg')).toBe(false);
  });

  it('verbindet keine Felder: Name und Straße zusammen sind kein Treffer', () => {
    expect(matchesLocalSearch(ERIKA, 'Erika Hauptstraße')).toBe(false);
  });
});

describe('matchesLocalSearch: Adresse mit Lücke', () => {
  const ONLY_DISTRICT = order({
    delivery_address: {
      street: null,
      house_number: null,
      city_district: 'Nordviertel (erfunden)',
    },
  });
  const ONLY_STREET = order({
    delivery_address: {
      street: 'Linienweg (erfunden)',
      house_number: null,
      city_district: null,
    },
  });
  const ONLY_HOUSE = order({
    delivery_address: { street: null, house_number: '7a', city_district: null },
  });
  const NOTHING = order({
    delivery_address: { street: null, house_number: null, city_district: null },
  });

  it('trifft nie auf das Wort „null“ oder „undefined“', () => {
    for (const gap of [ONLY_DISTRICT, ONLY_STREET, ONLY_HOUSE, NOTHING]) {
      expect(matchesLocalSearch(gap, 'null')).toBe(false);
      expect(matchesLocalSearch(gap, 'undefined')).toBe(false);
    }
  });

  it('findet, was da ist', () => {
    expect(matchesLocalSearch(ONLY_DISTRICT, 'nordviertel')).toBe(true);
    expect(matchesLocalSearch(ONLY_STREET, 'linienweg')).toBe(true);
    expect(matchesLocalSearch(ONLY_HOUSE, '7a')).toBe(true);
  });

  it('trifft nicht den Platzhalter der Anzeige: Bestellungen ohne Adresse zu suchen ist kein Ziel', () => {
    for (const query of ['ohne', 'adresse', 're', 'ohne Adresse']) {
      expect(matchesLocalSearch(NOTHING, query)).toBe(false);
    }
  });

  it('findet nicht, was fehlt', () => {
    expect(matchesLocalSearch(ONLY_STREET, '7a')).toBe(false);
    expect(matchesLocalSearch(ONLY_HOUSE, 'linienweg')).toBe(false);
    expect(matchesLocalSearch(NOTHING, 'linienweg')).toBe(false);
  });
});

describe('matchesLocalSearch: was nicht durchsucht wird', () => {
  it('findet keine Postleitzahl, Etage oder Notiz — sie stehen nicht in der Listenzeile', () => {
    expect(matchesLocalSearch(ERIKA, '10115')).toBe(false);
    expect(matchesLocalSearch(ERIKA, '3. OG')).toBe(false);
    expect(matchesLocalSearch(ERIKA, 'Klingel defekt')).toBe(false);
  });

  it('findet keinen Stand und keine Bestellart als Wort', () => {
    expect(matchesLocalSearch(ERIKA, 'offen')).toBe(false);
    expect(matchesLocalSearch(ERIKA, 'Lieferung')).toBe(false);
  });
});

describe('matchesLocalSearch: leerer Begriff', () => {
  it('lässt bei leerem oder nur aus Leerzeichen bestehendem Begriff jede Bestellung stehen', () => {
    expect(matchesLocalSearch(ERIKA, '')).toBe(true);
    expect(matchesLocalSearch(ERIKA, '   ')).toBe(true);
    expect(matchesLocalSearch(order({ contact_name: null }), '')).toBe(true);
  });
});

describe('phoneSuffixOf', () => {
  it('nimmt einen Begriff aus mindestens 3 Ziffern als Ende der Rufnummer', () => {
    expect(phoneSuffixOf('074')).toBe('074');
    expect(phoneSuffixOf('23125105')).toBe('23125105');
  });

  it('entfernt Leerzeichen und zählt nur die Ziffern', () => {
    expect(phoneSuffixOf('0 74')).toBe('074');
    expect(phoneSuffixOf(' 0 7 4 ')).toBe('074');
  });

  it('entfernt Plus und übliche Trennzeichen einer Rufnummer', () => {
    expect(phoneSuffixOf('+49 30')).toBe('4930');
    // Ab 7 Ziffern fällt die führende 0 der Vorwahl weg (siehe unten).
    expect(phoneSuffixOf('030-23125/105')).toBe('3023125105');
    expect(phoneSuffixOf('(030) 105')).toBe('030105');
    expect(phoneSuffixOf('23125.105')).toBe('23125105');
  });

  it('gibt bei weniger als 3 Ziffern null', () => {
    expect(phoneSuffixOf('07')).toBeNull();
    expect(phoneSuffixOf('0 7')).toBeNull();
    expect(phoneSuffixOf('+4')).toBeNull();
  });

  it('gibt bei Buchstaben im Begriff null', () => {
    expect(phoneSuffixOf('07a')).toBeNull();
    expect(phoneSuffixOf('12a')).toBeNull();
    expect(phoneSuffixOf('Musterweg 12')).toBeNull();
    expect(phoneSuffixOf('erika')).toBeNull();
  });

  it('gibt bei leerem Begriff oder nur Trennzeichen null', () => {
    expect(phoneSuffixOf('')).toBeNull();
    expect(phoneSuffixOf('   ')).toBeNull();
    expect(phoneSuffixOf('+ - /')).toBeNull();
  });

  it('sendet bei mehr als 15 Ziffern die letzten 15 (Obergrenze des Servers)', () => {
    expect(phoneSuffixOf('123456789012345')).toBe('123456789012345');
    expect(phoneSuffixOf('1234567890123456')).toBe('234567890123456');
  });

  it('nimmt einer ganzen Rufnummer (ab 7 Ziffern) die führende 0 bzw. 00, damit sie zum gespeicherten +49-Format passt', () => {
    expect(phoneSuffixOf('030 23125 222')).toBe('3023125222');
    expect(phoneSuffixOf('0049 30 23125 222')).toBe('493023125222');
    expect(phoneSuffixOf('+49 30 23125 222')).toBe('493023125222');
  });

  it('entfernt die eingeklammerte Inlands-0 einer internationalen Schreibweise', () => {
    expect(phoneSuffixOf('+49 (0)30 23125 222')).toBe('493023125222');
    expect(phoneSuffixOf('0049 (0)30 23125 222')).toBe('493023125222');
    expect(phoneSuffixOf('+49 (0)30 23125 222')).toBe(phoneSuffixOf('+49 30 23125 222'));
  });

  it('lässt kurze Enden mit führender 0 unverändert', () => {
    expect(phoneSuffixOf('074')).toBe('074');
    expect(phoneSuffixOf('0074')).toBe('0074');
    expect(phoneSuffixOf('023125')).toBe('023125');
  });

  it('lässt einen Begriff aus Buchstaben und Ziffern lokal (keine Server-Suche)', () => {
    expect(phoneSuffixOf('Tel. 0170 1234567')).toBeNull();
  });
});

describe('searchDay', () => {
  const OTHER = order({ order_number: '1050', contact_name: 'Max Muster (erfunden)' });
  const SECOND = {
    ...order({ order_number: '1060', contact_name: 'Lena Probe (erfunden)' }),
    id: '0d1d0d1d-0d1d-4d1d-8d1d-0d1d0d1d0d03',
  };
  const INCOMPLETE: IncompleteOrderListItem = {
    id: '0d1d0d1d-0d1d-4d1d-8d1d-0d1d0d1d0d09',
    order_number: '1099',
    business_date: '2026-10-06',
    problem: 'delivery_without_address',
  };
  const list: DayOrdersResponse = {
    orders: [ERIKA, { ...OTHER, id: '0d1d0d1d-0d1d-4d1d-8d1d-0d1d0d1d0d02' }, SECOND],
    incomplete: [INCOMPLETE],
    truncated: false,
    business_date: '2026-10-06',
  };
  const UNKNOWN = '0d1d0d1d-0d1d-4d1d-8d1d-0d1d0d1d0dff';

  it('lässt bei leerem Begriff alles stehen und meldet nichts', () => {
    const hits = searchDay(list, '  ', new Set([UNKNOWN]));
    expect(hits.orders).toEqual(list.orders);
    expect(hits.incomplete).toBe(0);
    expect(hits.unknownServerHits).toBe(0);
  });

  it('behält die Reihenfolge der Serverliste, auch wenn Treffer aus beiden Quellen kommen', () => {
    // „probe“ trifft 1060 lokal; der Server trifft 1042.
    const hits = searchDay(list, 'probe', new Set([ERIKA.id]));
    expect(hits.orders.map((o) => o.order_number)).toEqual(['1042', '1060']);
  });

  it('zählt eine Server-ID, die weder in der Liste noch unter den unvollständigen steht, ohne Zeile', () => {
    const hits = searchDay(list, '777', new Set([UNKNOWN, SECOND.id]));
    expect(hits.orders.map((o) => o.order_number)).toEqual(['1060']);
    expect(hits.unknownServerHits).toBe(1);
  });

  it('zählt nichts als „neuer als die Liste“, solange die Antwort zu einem älteren Listenstand gehört', () => {
    const hits = searchDay(list, '777', new Set([UNKNOWN, SECOND.id]), false);
    expect(hits.orders.map((o) => o.order_number)).toEqual(['1060']);
    expect(hits.unknownServerHits).toBe(0);
  });

  it('zählt unvollständige Bestellungen über ihre Nummer und über eine Server-ID, nicht als neuer als die Liste', () => {
    expect(searchDay(list, '099', null).incomplete).toBe(1);
    expect(searchDay(list, '777', new Set([INCOMPLETE.id])).incomplete).toBe(1);
    expect(searchDay(list, '777', new Set([INCOMPLETE.id])).unknownServerHits).toBe(0);
    expect(searchDay(list, 'erika', null).incomplete).toBe(0);
  });
});

describe('matchesLocalSearch: Merkmal Preis von Hand', () => {
  it('durchsucht das Merkmal nicht: die Suche bleibt bei Nummer, Name und Adresse', () => {
    const manual: DayOrderListItem = {
      ...order({ contact_name: 'Erika Beispiel (erfunden)' }),
      manual_total: true,
    };

    expect(matchesLocalSearch(manual, 'Preis von Hand')).toBe(false);
    expect(matchesLocalSearch(manual, 'Erika')).toBe(true);
  });
});
