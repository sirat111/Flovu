import type { ContractTerms, ContractVersion } from '@fluvo/schemas/operator-contract';
import type { PriceListTerms } from '@fluvo/schemas/operator-price-list';
import { describe, expect, it } from 'vitest';
import {
  changeDay,
  dateHints,
  readContractForm,
  startForm,
  toggle,
  touch,
  withStatus,
  type ContractForm,
} from './form';
import { cancelledSince, firstVersion, nextAfter, nextUpcoming, versionOn } from './rules';
import { refillSentence, sourceHint } from './words';

// Reine Regeln des Vertrags je Kunde: was der Block über heute sagt, wie das Formular vorbelegt wird und was daraus an
// den Server geht. Beträge und Satz sind erfunden; Geld als ganze Cent.

const TODAY = '2026-12-16';
const TENANT = '7e57e57e-0000-4000-8000-0000000000a1';

const TERMS: ContractTerms = {
  valid_from: TODAY,
  status: 'active',
  commission_rate_bp: 123,
  setup_fee_cents: 9999,
  minimum_cents: 1234,
  modules: {
    base: { price_cents: 1111 },
    kitchen: { price_cents: 2000 },
    kitchen_station: { price_cents: 333, count: 2 },
    driver: null,
    website: null,
    phone_ai: { price_cents: 0 },
    whatsapp: null,
  },
};

const LIST: PriceListTerms = {
  valid_from: '2026-12-01',
  commission_rate_bp: 150,
  setup_fee_cents: 8888,
  module_prices_cents: {
    base: 1111,
    kitchen: 2222,
    kitchen_station: 333,
    driver: 4444,
    website: 5555,
    phone_ai: 0,
    whatsapp: 0,
  },
};

const OTHER_LIST: PriceListTerms = {
  valid_from: '2027-01-01',
  commission_rate_bp: 200,
  setup_fee_cents: 7777,
  module_prices_cents: {
    base: 1212,
    kitchen: 2323,
    kitchen_station: 434,
    driver: 4545,
    website: 5656,
    phone_ai: 101,
    whatsapp: 202,
  },
};

function v(
  versionNo: number,
  state: ContractVersion['state'],
  validFrom: string,
  status: ContractTerms['status'],
): ContractVersion {
  return {
    version_no: versionNo,
    created_at: '2026-12-16T09:00:00.000Z',
    state,
    terms: { ...TERMS, valid_from: validFrom, status },
  };
}

describe('cancelled since', () => {
  it('is nothing while the version of today is not a cancellation', () => {
    expect(cancelledSince([v(1, 'current', '2026-12-01', 'active')])).toBeNull();
    expect(cancelledSince([v(1, 'upcoming', '2027-01-01', 'cancelled')])).toBeNull();
    expect(cancelledSince([])).toBeNull();
  });

  it('is the day of the cancellation valid today', () => {
    const versions = [
      v(2, 'current', '2026-12-10', 'cancelled'),
      v(1, 'past', '2026-11-03', 'active'),
    ];
    expect(cancelledSince(versions)).toBe('2026-12-10');
  });

  it('counts two cancellations in a row from the earlier one', () => {
    const versions = [
      v(3, 'current', '2026-12-10', 'cancelled'),
      v(2, 'past', '2026-12-01', 'cancelled'),
      v(1, 'past', '2026-11-03', 'active'),
    ];
    expect(cancelledSince(versions)).toBe('2026-12-01');
  });

  it('ends the run at an active version in between', () => {
    const versions = [
      v(3, 'current', '2026-12-10', 'cancelled'),
      v(2, 'past', '2026-12-05', 'paused'),
      v(1, 'past', '2026-12-01', 'cancelled'),
    ];
    expect(cancelledSince(versions)).toBe('2026-12-10');
  });

  it('ignores a replaced version', () => {
    // 2 wurde am selben Tag durch 3 berichtigt und gilt nie; die Kündigungen 1, 3 und 4 hängen zusammen.
    const versions = [
      v(4, 'current', '2026-12-10', 'cancelled'),
      v(3, 'past', '2026-12-05', 'cancelled'),
      v(2, 'superseded', '2026-12-05', 'active'),
      v(1, 'past', '2026-12-01', 'cancelled'),
    ];
    expect(cancelledSince(versions)).toBe('2026-12-01');
  });
});

describe('next upcoming version', () => {
  it('is the earliest version still to come', () => {
    const versions = [
      v(4, 'upcoming', '2027-03-01', 'active'),
      v(3, 'upcoming', '2027-02-01', 'paused'),
      v(2, 'current', TODAY, 'active'),
    ];
    expect(nextUpcoming(versions)?.version_no).toBe(3);
  });

  it('is nothing when nothing is to come', () => {
    expect(nextUpcoming([v(1, 'current', TODAY, 'active')])).toBeNull();
  });
});

describe('the version that applies on a day', () => {
  const pizzeria = [v(2, 'upcoming', '2027-02-01', 'paused'), v(1, 'current', TODAY, 'active')];

  it('is the latest one begun by that day, the first day included', () => {
    expect(versionOn(pizzeria, TODAY)?.version_no).toBe(1);
    expect(versionOn(pizzeria, '2027-01-31')?.version_no).toBe(1);
    expect(versionOn(pizzeria, '2027-02-01')?.version_no).toBe(2);
    expect(versionOn(pizzeria, '2027-03-01')?.version_no).toBe(2);
    expect(versionOn(pizzeria, '2026-12-15')).toBeNull();
  });

  it('never counts a replaced version and orders a backdated one by its day', () => {
    const versions = [
      v(4, 'past', '2026-12-01', 'paused'),
      v(3, 'current', '2026-12-10', 'active'),
      v(2, 'superseded', '2026-12-10', 'cancelled'),
      v(1, 'past', '2026-11-03', 'setup'),
    ];
    expect(versionOn(versions, '2026-12-10')?.version_no).toBe(3);
    expect(versionOn(versions, '2026-12-31')?.version_no).toBe(3);
    expect(versionOn(versions, '2026-12-05')?.version_no).toBe(4);
    expect(versionOn(versions, '2026-11-30')?.version_no).toBe(1);
  });

  it('falls back to the first one on the time line, never a replaced one', () => {
    const onlyAhead = [
      v(3, 'upcoming', '2027-03-01', 'active'),
      v(2, 'upcoming', '2027-01-01', 'setup'),
      v(1, 'superseded', '2027-01-01', 'active'),
    ];
    expect(firstVersion(onlyAhead)?.version_no).toBe(2);
    expect(firstVersion(pizzeria)?.version_no).toBe(1);
    expect(firstVersion([])).toBeNull();
  });

  it('knows the next one after a day, never a replaced one', () => {
    expect(nextAfter(pizzeria, TODAY)?.version_no).toBe(2);
    expect(nextAfter(pizzeria, '2027-02-01')).toBeNull();
    const replaced = [...pizzeria, v(3, 'superseded', '2027-03-01', 'active')];
    expect(nextAfter(replaced, '2027-02-01')).toBeNull();
  });
});

const FIRST = startForm(TODAY, [], LIST).form;

describe('the first version', () => {
  it('is filled from the price list: today, active, only the base booked, one station, no minimum', () => {
    const { form, source } = startForm(TODAY, [], LIST);
    expect(form.values).toEqual({
      valid_from: TODAY,
      base: '11,11',
      kitchen: '22,22',
      kitchen_station: '3,33',
      station_count: '1',
      driver: '44,44',
      website: '55,55',
      phone_ai: '0,00',
      whatsapp: '0,00',
      commission_rate: '1,50',
      setup_fee: '88,88',
      minimum: '',
    });
    expect(form.status).toBe('active');
    expect(Object.values(form.booked)).toEqual([false, false, false, false, false, false]);
    expect(source).toEqual({ kind: 'list', from: '2026-12-01' });
  });

  it('is empty without a price list', () => {
    const { form, source } = startForm(TODAY, [], null);
    expect(form.values.base).toBe('');
    expect(form.values.commission_rate).toBe('');
    expect(form.values.setup_fee).toBe('');
    expect(form.values.station_count).toBe('1');
    expect(form.values.valid_from).toBe(TODAY);
    expect(source).toEqual({ kind: 'none' });
    expect(startForm(TODAY, [], 'unavailable').source).toEqual({ kind: 'unknown' });
  });
});

// Heute gültig wie TERMS; ab 01.02.2027 eine geplante Pause mit anderen Modulen, angelegt mit höherer Nummer.
const PAUSE: ContractVersion = {
  version_no: 2,
  created_at: '2026-12-16T10:00:00.000Z',
  state: 'upcoming',
  terms: {
    valid_from: '2027-02-01',
    status: 'paused',
    commission_rate_bp: 250,
    setup_fee_cents: 5000,
    minimum_cents: null,
    modules: {
      base: { price_cents: 1010 },
      kitchen: null,
      kitchen_station: null,
      driver: { price_cents: 4000 },
      website: null,
      phone_ai: null,
      whatsapp: { price_cents: 0 },
    },
  },
};
const PIZZERIA = [PAUSE, v(1, 'current', TODAY, 'active')];
const OPEN = startForm(TODAY, PIZZERIA, LIST);
const LATER_DAY = '2027-03-01';
const toPause = (form: ContractForm, list: PriceListTerms | null | 'unavailable' = OTHER_LIST) =>
  changeDay(form, LATER_DAY, PIZZERIA, list, LIST);
const toToday = (form: ContractForm) => changeDay(form, TODAY, PIZZERIA, LIST, LIST);
const day = (form: ContractForm, on: string) => ({
  ...form,
  values: { ...form.values, valid_from: on },
});

describe('a later version', () => {
  it('is filled from the version that applies today, with its status, valid from today', () => {
    const { form, source } = OPEN;
    expect(form.status).toBe('active');
    expect(form.booked).toEqual({
      kitchen: true,
      kitchen_station: true,
      driver: false,
      website: false,
      phone_ai: true,
      whatsapp: false,
    });
    expect(form.values).toEqual({
      valid_from: TODAY,
      base: '11,11',
      kitchen: '20,00',
      kitchen_station: '3,33',
      station_count: '2',
      // Nicht gebucht: der Preis der Preisliste, falls jemand es anhakt.
      driver: '44,44',
      website: '55,55',
      phone_ai: '0,00',
      whatsapp: '0,00',
      commission_rate: '1,23',
      setup_fee: '99,99',
      minimum: '12,34',
    });
    expect(source).toEqual({ kind: 'version', day: TODAY, from: TODAY });
  });

  it('leaves the modules not booked empty without a price list', () => {
    const { form } = startForm(TODAY, PIZZERIA, null);
    expect([form.values.driver, form.values.website, form.values.whatsapp]).toEqual(['', '', '']);
    expect(form.values.kitchen).toBe('20,00');
  });

  it('takes the first version when none applies yet', () => {
    const { form, source } = startForm(TODAY, [PAUSE], LIST);
    expect(form.status).toBe('paused');
    expect(form.values.driver).toBe('40,00');
    expect(form.values.valid_from).toBe(TODAY);
    expect(source).toEqual({ kind: 'first', day: TODAY, from: '2027-02-01' });
  });
});

describe('another day', () => {
  it('takes the version of that day and the prices of its list for what is not booked', () => {
    const { form, source } = toPause(day(OPEN.form, LATER_DAY));
    expect(form.status).toBe('paused');
    expect(form.booked).toEqual({
      kitchen: false,
      kitchen_station: false,
      driver: true,
      website: false,
      phone_ai: false,
      whatsapp: true,
    });
    expect(form.values).toEqual({
      valid_from: LATER_DAY,
      base: '10,10',
      kitchen: '23,23',
      kitchen_station: '4,34',
      station_count: '1',
      driver: '40,00',
      website: '56,56',
      phone_ai: '1,01',
      whatsapp: '0,00',
      commission_rate: '2,50',
      setup_fee: '50,00',
      minimum: '',
    });
    expect(source).toEqual({ kind: 'version', day: LATER_DAY, from: '2027-02-01' });
  });

  it('gives back the old values on the old day', () => {
    const there = toPause(day(OPEN.form, LATER_DAY)).form;
    expect(toToday(day(there, TODAY)).form).toEqual(OPEN.form);
  });

  it('takes the first version for a day before it', () => {
    const { form, source } = changeDay(
      day(OPEN.form, '2026-11-01'),
      '2026-11-01',
      PIZZERIA,
      LIST,
      LIST,
    );
    expect(form.status).toBe('active');
    expect(source).toEqual({ kind: 'first', day: '2026-11-01', from: TODAY });
  });

  it('takes the version of the day even when its price list cannot be loaded', () => {
    const { form, source } = toPause(day(OPEN.form, LATER_DAY), 'unavailable');
    expect(form.status).toBe('paused');
    expect(form.values.driver).toBe('40,00');
    // Listenpreise bleiben, wie sie sind.
    expect(form.values.kitchen).toBe('20,00');
    expect(form.values.website).toBe('55,55');
    expect(source).toEqual({ kind: 'version', day: LATER_DAY, from: '2027-02-01' });
  });

  it('keeps a chosen status', () => {
    expect(toPause(withStatus(OPEN.form, 'setup')).form.status).toBe('setup');
  });

  it('keeps a box ticked or unticked by hand', () => {
    const website = toPause(toggle(OPEN.form, 'website').form).form;
    expect(website.booked.website).toBe(true);
    expect(website.values.website).toBe('56,56');
    const driverOff = toggle(toggle(OPEN.form, 'driver').form, 'driver').form;
    expect(toPause(driverOff).form.booked.driver).toBe(false);
  });

  it('keeps a typed price, count and rate together with their boxes', () => {
    const kitchen = toPause(touch(OPEN.form, 'kitchen', '30,00')).form;
    expect(kitchen.booked.kitchen).toBe(true);
    expect(kitchen.values.kitchen).toBe('30,00');
    const count = toPause(touch(OPEN.form, 'station_count', '3')).form;
    expect(count.booked).toMatchObject({ kitchen: true, kitchen_station: true });
    expect(count.values.station_count).toBe('3');
    expect(count.values.kitchen).toBe('23,23');
    const rate = toPause(touch(OPEN.form, 'commission_rate', '1,00')).form;
    expect(rate.values.commission_rate).toBe('1,00');
    expect(rate.values.setup_fee).toBe('50,00');
  });

  it('keeps a typed minimum together with the booked phone AI', () => {
    const { form } = toPause(touch(OPEN.form, 'minimum', '20,00'));
    expect(form.booked).toMatchObject({ phone_ai: true, whatsapp: true });
    expect(form.values.minimum).toBe('20,00');
  });

  it('holds the kitchen manager when the station is ticked', () => {
    const again = toggle(toggle(OPEN.form, 'kitchen_station').form, 'kitchen_station').form;
    expect(toPause(day(again, LATER_DAY)).form.booked).toMatchObject({
      kitchen: true,
      kitchen_station: true,
    });
  });

  it('never books the station without the kitchen manager', () => {
    const paused = startForm(LATER_DAY, PIZZERIA, LIST).form;
    const kitchenOff = toggle(toggle(paused, 'kitchen').form, 'kitchen').form;
    const { form } = toToday(day(kitchenOff, TODAY));
    expect(form.booked).toMatchObject({ kitchen: false, kitchen_station: false });
    const stationOn = toggle(toggle(paused, 'kitchen').form, 'kitchen_station').form;
    expect(toPause(stationOn).form.booked).toMatchObject({
      kitchen: true,
      kitchen_station: true,
    });
  });

  it('fills again only untouched fields of a first version from the price list of the day', () => {
    const touched = touch(FIRST, 'kitchen', '30,00');
    const { form, source } = changeDay(
      day(touched, '2027-01-01'),
      '2027-01-01',
      [],
      OTHER_LIST,
      LIST,
    );
    expect(form.values.kitchen).toBe('30,00');
    expect(form.values.base).toBe('12,12');
    expect(form.values.commission_rate).toBe('2,00');
    expect(form.values.setup_fee).toBe('77,77');
    expect(form.values.station_count).toBe('1');
    expect(form.values.minimum).toBe('');
    expect(source).toEqual({ kind: 'list', from: '2027-01-01' });
  });

  it('takes the price list of today for a first version on a day without one', () => {
    const { form, source } = changeDay(day(FIRST, '2026-10-01'), '2026-10-01', [], null, LIST);
    expect(form.values.base).toBe('11,11');
    expect(source).toEqual({ kind: 'fallback', day: '2026-10-01', from: '2026-12-01' });
  });

  it('keeps the source of a first version whose price list cannot be loaded', () => {
    const { form, source } = changeDay(
      day(FIRST, '2027-01-01'),
      '2027-01-01',
      [],
      'unavailable',
      LIST,
    );
    expect(form.values.base).toBe('11,11');
    expect(source).toBeNull();
  });
});

describe('booking modules', () => {
  const start = FIRST;

  it('books a module and says which field to fill', () => {
    const { form, said } = toggle(start, 'driver');
    expect(form.booked.driver).toBe(true);
    expect(said).toBe('Preis für Fahrermanager eingeben.');
  });

  it('keeps the station locked while the kitchen manager is not booked', () => {
    const { form, said } = toggle(start, 'kitchen_station');
    expect(form).toBe(start);
    expect(said).toBeNull();
  });

  it('takes the station along when the kitchen manager goes', () => {
    const withKitchen = toggle(start, 'kitchen').form;
    const withStation = toggle(withKitchen, 'kitchen_station');
    expect(withStation.form.booked.kitchen_station).toBe(true);
    expect(withStation.said).toBe('Preis und Anzahl für Weitere Küchenstation eingeben.');
    const { form, said } = toggle(withStation.form, 'kitchen');
    expect(form.booked).toMatchObject({ kitchen: false, kitchen_station: false });
    expect(said).toBe(
      'Preis für Küchenmanager entfällt. Weitere Küchenstation entfernt, weil Küchenmanager nicht gebucht ist.',
    );
  });

  it('offers the minimum only with the phone AI or WhatsApp', () => {
    const phone = toggle(start, 'phone_ai');
    expect(phone.said).toBe(
      'Preis für KI-Telefon eingeben. Mindestbetrag eintragen, falls es einen gibt.',
    );
    const both = toggle(phone.form, 'whatsapp');
    expect(both.said).toBe('Preis für WhatsApp eingeben.');
    const onlyWhatsapp = toggle(both.form, 'phone_ai');
    expect(onlyWhatsapp.said).toBe('Preis für KI-Telefon entfällt.');
    const none = toggle(onlyWhatsapp.form, 'whatsapp');
    expect(none.said).toBe('Preis für WhatsApp entfällt. Mindestbetrag entfällt.');
  });

  it('remembers the text of a field that went away', () => {
    const booked = touch(toggle(start, 'driver').form, 'driver', '40,00');
    const gone = toggle(booked, 'driver').form;
    expect(toggle(gone, 'driver').form.values.driver).toBe('40,00');
  });
});

describe('reading the form', () => {
  const ticked = (...modules: Parameters<typeof toggle>[1][]): ContractForm =>
    modules.reduce((form, module) => toggle(form, module).form, FIRST);

  it('sends whole cents, basis points, the count and the minimum of the shown fields', () => {
    const form = touch(
      touch(ticked('kitchen', 'kitchen_station', 'phone_ai'), 'station_count', '2'),
      'minimum',
      '12,34',
    );
    expect(readContractForm(form, TENANT, 4)).toEqual({
      ok: true,
      body: {
        tenant_id: TENANT,
        expected_version_no: 4,
        terms: {
          valid_from: TODAY,
          status: 'active',
          commission_rate_bp: 150,
          setup_fee_cents: 8888,
          minimum_cents: 1234,
          modules: {
            base: { price_cents: 1111 },
            kitchen: { price_cents: 2222 },
            kitchen_station: { price_cents: 333, count: 2 },
            driver: null,
            website: null,
            phone_ai: { price_cents: 0 },
            whatsapp: null,
          },
        },
      },
    });
  });

  it('ignores hidden fields and reads an empty minimum as none', () => {
    const hidden = touch(touch(FIRST, 'driver', 'falsch'), 'minimum', '0');
    const read = readContractForm(hidden, TENANT, null);
    expect(read.ok).toBe(true);
    if (read.ok) {
      expect(read.body.terms.minimum_cents).toBeNull();
      expect(read.body.terms.modules.driver).toBeNull();
      expect(read.body.expected_version_no).toBeNull();
    }
    const empty = readContractForm(ticked('whatsapp'), TENANT, null);
    expect(empty.ok && empty.body.terms.minimum_cents).toBeNull();
  });

  it.each([
    ['valid_from', '', 'Datum fehlt oder ist ungültig.'],
    ['valid_from', '2019-12-31', 'Datum fehlt oder ist ungültig.'],
    ['valid_from', '2100-01-01', 'Datum fehlt oder ist ungültig.'],
    ['kitchen', '22.22', 'Betrag wie 12,50 eingeben, höchstens 100.000,00 €.'],
    ['station_count', '0', 'Anzahl von 1 bis 99 eingeben.'],
    ['station_count', '100', 'Anzahl von 1 bis 99 eingeben.'],
    ['station_count', '1,5', 'Anzahl von 1 bis 99 eingeben.'],
    ['commission_rate', '100,01', 'Satz wie 1,23 eingeben, höchstens 100,00 %.'],
    ['setup_fee', '', 'Betrag wie 12,50 eingeben, höchstens 100.000,00 €.'],
    ['minimum', '0', 'Leer lassen, wenn es keinen gibt.'],
    ['minimum', '0,00', 'Leer lassen, wenn es keinen gibt.'],
    ['minimum', 'zwölf', 'Betrag wie 12,50 eingeben, höchstens 100.000,00 €.'],
  ] as const)('marks %s with %j as wrong', (field, text, error) => {
    const form = touch(ticked('kitchen', 'kitchen_station', 'phone_ai'), field, text);
    const read = readContractForm(form, TENANT, null);
    expect(read.ok).toBe(false);
    if (!read.ok) {
      expect(read.errors[field]).toBe(error);
      expect(Object.values(read.errors).filter((e) => e !== null)).toHaveLength(1);
    }
  });
});

describe('hints at the day', () => {
  const versions = [v(2, 'current', TODAY, 'active'), v(1, 'past', '2026-11-03', 'setup')];

  it('says that a day in the past applies backwards', () => {
    expect(dateHints('2026-10-01', TODAY, versions, 'active')).toEqual([
      'Liegt in der Vergangenheit: Die Fassung gilt rückwirkend.',
      'Gilt nur, bis die Fassung ab 03.11.2026 beginnt. Diese bleibt unverändert.',
    ]);
  });

  it('says that a version of the same day will be replaced', () => {
    expect(dateHints(TODAY, TODAY, versions, 'active')).toEqual([
      'Ab 16.12.2026 gibt es schon eine Fassung. Die neue ersetzt sie.',
    ]);
    expect(dateHints('2026-11-03', TODAY, versions, 'active')).toEqual([
      'Liegt in der Vergangenheit: Die Fassung gilt rückwirkend.',
      'Ab 03.11.2026 gibt es schon eine Fassung. Die neue ersetzt sie.',
      'Gilt nur, bis die Fassung ab 16.12.2026 beginnt. Diese bleibt unverändert.',
    ]);
  });

  it('names the next version after the day, never a replaced one', () => {
    const ahead = [PAUSE, ...versions, v(3, 'superseded', '2027-03-01', 'active')];
    expect(dateHints(TODAY, TODAY, ahead, 'active')).toEqual([
      'Ab 16.12.2026 gibt es schon eine Fassung. Die neue ersetzt sie.',
      'Gilt nur, bis die Fassung ab 01.02.2027 beginnt. Diese bleibt unverändert.',
    ]);
    expect(dateHints('2027-02-01', TODAY, ahead, 'active')).toEqual([
      'Ab 01.02.2027 gibt es schon eine Fassung. Die neue ersetzt sie.',
    ]);
    expect(dateHints('2027-02-02', TODAY, ahead, 'active')).toEqual([]);
  });

  // Eine Kündigung nimmt die spätere Fassung mit; „bleibt unverändert“ widerspräche dem Hinweis am Status.
  it('says for a cancellation that a later version has to be cancelled as well', () => {
    expect(dateHints('2027-01-01', TODAY, [PAUSE, ...versions], 'cancelled')).toEqual([
      'Danach gilt noch die Fassung ab 01.02.2027 (pausiert). Sie muss mit gekündigt werden; das wird vor dem Anlegen gefragt.',
    ]);
    const two = [v(4, 'upcoming', '2027-03-01', 'active'), PAUSE, ...versions];
    expect(dateHints('2027-01-01', TODAY, two, 'cancelled')).toEqual([
      'Danach gelten noch die Fassungen ab 01.02.2027 (pausiert) und ab 01.03.2027 (aktiv). Sie müssen mit gekündigt werden; das wird vor dem Anlegen gefragt.',
    ]);
  });

  it('says nothing for a cancellation about later versions that are cancelled or replaced', () => {
    const over = [
      v(5, 'upcoming', '2027-02-01', 'cancelled'),
      v(4, 'superseded', '2027-02-01', 'active'),
      ...versions,
    ];
    expect(dateHints('2027-01-01', TODAY, over, 'cancelled')).toEqual([]);
  });

  it('says nothing about a later day without a version or a day that is none', () => {
    expect(dateHints('2027-01-01', TODAY, versions, 'active')).toEqual([]);
    expect(dateHints('', TODAY, versions, 'active')).toEqual([]);
  });
});

describe('saying what another day filled in', () => {
  const PAUSE_SAID =
    'Neu vorausgefüllt mit der am 01.03.2027 geltenden Fassung, gültig ab 01.02.2027.';
  const NOT_LOADED = 'Die Preisliste für diesen Tag ist gerade nicht verfügbar.';

  it('names the version and a changed status, once, without amounts', () => {
    expect(toPause(day(OPEN.form, LATER_DAY)).said).toBe(`${PAUSE_SAID} Status: pausiert.`);
    const setup = withStatus(OPEN.form, 'setup');
    expect(toPause(day(setup, LATER_DAY)).said).toBe(PAUSE_SAID);
  });

  it('names the first version for a day before it', () => {
    const paused = startForm(LATER_DAY, PIZZERIA, LIST).form;
    expect(changeDay(day(paused, '2026-11-01'), '2026-11-01', PIZZERIA, LIST, LIST).said).toBe(
      'Am 01.11.2026 gilt noch keine Fassung. Neu vorausgefüllt mit der ersten, gültig ab 16.12.2026. Status: aktiv.',
    );
  });

  it('names only the price list when only prices of boxes ticked by hand changed', () => {
    const website = toggle(OPEN.form, 'website').form;
    expect(
      changeDay(day(website, '2027-01-01'), '2027-01-01', PIZZERIA, OTHER_LIST, LIST).said,
    ).toBe('Preise neu aus der Preisliste, gültig ab 01.01.2027.');
    expect(toPause(day(website, LATER_DAY)).said).toBe(
      `${PAUSE_SAID} Status: pausiert. Preise neu aus der Preisliste, gültig ab 01.01.2027.`,
    );
  });

  it('adds that the price list cannot be loaded', () => {
    expect(toPause(day(OPEN.form, LATER_DAY), 'unavailable').said).toBe(
      `${PAUSE_SAID} Status: pausiert. ${NOT_LOADED}`,
    );
    const same = changeDay(
      day(OPEN.form, '2027-01-01'),
      '2027-01-01',
      PIZZERIA,
      'unavailable',
      LIST,
    );
    expect(same.said).toBe(NOT_LOADED);
  });

  it('says nothing when nothing shown changed', () => {
    expect(
      changeDay(day(OPEN.form, '2027-01-01'), '2027-01-01', PIZZERIA, OTHER_LIST, LIST).said,
    ).toBeNull();
    expect(changeDay(day(FIRST, '2027-01-01'), '2027-01-01', [], LIST, LIST).said).toBeNull();
    // Nur der Preis eines nicht gebuchten Moduls ändert sich: nichts Sichtbares.
    const onlyHidden = { ...LIST, module_prices_cents: { ...LIST.module_prices_cents, driver: 1 } };
    expect(changeDay(day(FIRST, '2027-01-01'), '2027-01-01', [], onlyHidden, LIST).said).toBeNull();
    const typed = touch(toggle(OPEN.form, 'website').form, 'website', '50,00');
    expect(
      changeDay(day(typed, '2027-01-01'), '2027-01-01', PIZZERIA, OTHER_LIST, LIST).said,
    ).toBeNull();
  });

  it('names the price list for a first version', () => {
    expect(changeDay(day(FIRST, '2027-01-01'), '2027-01-01', [], OTHER_LIST, LIST).said).toBe(
      'Preise neu aus der Preisliste, gültig ab 01.01.2027.',
    );
  });

  it('names the source like the hint, without amounts', () => {
    expect(refillSentence({ kind: 'list', from: '2027-01-01' })).toBe(
      'Preise neu aus der Preisliste, gültig ab 01.01.2027.',
    );
    expect(refillSentence({ kind: 'fallback', day: '2026-10-01', from: '2026-12-01' })).toBe(
      'Für den 01.10.2026 gibt es keine Preisliste. Preise neu aus der heutigen, gültig ab 01.12.2026.',
    );
    expect(refillSentence({ kind: 'none' })).toBe(
      'Es gibt keine Preisliste. Preise von Hand eintragen.',
    );
  });

  it('names the version in the hint below the heading', () => {
    expect(sourceHint({ kind: 'version', day: '2026-12-22', from: TODAY }, null)).toBe(
      'Vorausgefüllt mit der am 22.12.2026 geltenden Fassung, gültig ab 16.12.2026. Alle Beträge netto, ohne Umsatzsteuer.',
    );
    expect(sourceHint({ kind: 'first', day: '2026-11-01', from: '2026-12-01' }, null)).toBe(
      'Am 01.11.2026 gilt noch keine Fassung. Vorausgefüllt mit der ersten, gültig ab 01.12.2026. Alle Beträge netto, ohne Umsatzsteuer.',
    );
  });
});
