import {
  CONTRACT_MAX_KITCHEN_STATIONS,
  ContractDateSchema,
  OperatorAppendContractBodySchema,
  type ContractStatus,
  type ContractVersion,
  type OperatorAppendContractBody,
} from '@fluvo/schemas/operator-contract';
import {
  parseEuroToCents,
  parsePercentToBasisPoints,
  type PriceListModule,
  type PriceListTerms,
} from '@fluvo/schemas/operator-price-list';
import { DATE_INVALID, MONEY_INVALID, RATE_INVALID } from '../../price-list/form-values';
import { formatDay, inputText, MODULE_NAMES } from '../../price-list/words';
import { firstVersion, livingAfter, nextAfter, versionOn } from './rules';
import {
  laterCancelHint,
  LIST_NOT_LOADED,
  refillSentence,
  STATUS_WORDS,
  versionSaid,
  type RefillSource,
  type Source,
  type TemplateSource,
} from './words';

// Werte des Vertragsformulars als getippter Text, ihre Vorbelegung und der Weg zum Auftrag an den Server. Rein, ohne
// Oberfläche. Vorbelegt wird aus der Fassung, die am gewählten Tag gilt, und für nicht gebuchte Module aus der
// Preisliste dieses Tages; ein anderer Tag füllt alles neu, was niemand angefasst hat. Geld wird nur über die Umrechner
// der Preisliste zu ganzen Cent, nie mit Gleitkomma.

export type OptionalModule = Exclude<PriceListModule, 'base'>;
export type FieldId =
  'valid_from' | PriceListModule | 'station_count' | 'commission_rate' | 'setup_fee' | 'minimum';
// Felder, deren Wert aus der Preisliste kommen kann.
type PriceField = PriceListModule | 'commission_rate' | 'setup_fee';

export type FormValues = Readonly<Record<FieldId, string>>;
export type FieldErrors = Readonly<Record<FieldId, string | null>>;
export type Booked = Readonly<Record<OptionalModule, boolean>>;

// Was jemand selbst gewählt, umgestellt oder getippt hat; das füllt kein anderer Tag neu.
interface Touched {
  readonly status: boolean;
  readonly boxes: readonly OptionalModule[];
  readonly fields: readonly FieldId[];
}

export interface ContractForm {
  readonly values: FormValues;
  readonly status: ContractStatus;
  readonly booked: Booked;
  readonly touched: Touched;
}

// Antwort zur Preisliste eines Tages: ihre Fassung, keine, oder nicht ladbar.
export type DayList = PriceListTerms | null | 'unavailable';

export const OPTIONAL_MODULES: readonly OptionalModule[] = [
  'kitchen',
  'kitchen_station',
  'driver',
  'website',
  'phone_ai',
  'whatsapp',
];
const MODULES: readonly PriceListModule[] = ['base', ...OPTIONAL_MODULES];
const PRICE_FIELDS: readonly PriceField[] = [...MODULES, 'commission_rate', 'setup_fee'];
const MONEY_FIELDS: readonly (PriceListModule | 'setup_fee')[] = [...MODULES, 'setup_fee'];

// Reihenfolge der Seite; das erste fehlerhafte Feld bekommt den Fokus.
export const FIELD_ORDER: readonly FieldId[] = [
  'valid_from',
  'base',
  'kitchen',
  'kitchen_station',
  'station_count',
  'driver',
  'website',
  'phone_ai',
  'whatsapp',
  'commission_rate',
  'setup_fee',
  'minimum',
];

// Wie ein Feld in einer Ansage heißt.
export function fieldName(id: FieldId): string {
  switch (id) {
    case 'valid_from':
      return 'Gültig ab';
    case 'station_count':
      return `Anzahl ${MODULE_NAMES.kitchen_station}`;
    case 'commission_rate':
      return 'Provision KI-Bestellungen';
    case 'setup_fee':
      return 'Einrichtung';
    case 'minimum':
      return 'Mindestbetrag';
    default:
      return `Preis für ${MODULE_NAMES[id]}`;
  }
}

export const COUNT_INVALID = `Anzahl von 1 bis ${CONTRACT_MAX_KITCHEN_STATIONS} eingeben.`;
export const MINIMUM_ZERO = 'Leer lassen, wenn es keinen gibt.';
const PAST_DAY = 'Liegt in der Vergangenheit: Die Fassung gilt rückwirkend.';

export const NO_ERRORS: FieldErrors = {
  valid_from: null,
  base: null,
  kitchen: null,
  kitchen_station: null,
  station_count: null,
  driver: null,
  website: null,
  phone_ai: null,
  whatsapp: null,
  commission_rate: null,
  setup_fee: null,
  minimum: null,
};

const NO_TEXT: FormValues = {
  valid_from: '',
  base: '',
  kitchen: '',
  kitchen_station: '',
  station_count: '',
  driver: '',
  website: '',
  phone_ai: '',
  whatsapp: '',
  commission_rate: '',
  setup_fee: '',
  minimum: '',
};

function listValue(list: PriceListTerms | null, field: PriceField): string {
  if (list === null) return '';
  if (field === 'commission_rate') return inputText(list.commission_rate_bp);
  if (field === 'setup_fee') return inputText(list.setup_fee_cents);
  return inputText(list.module_prices_cents[field]);
}

function nothingBooked(): Record<OptionalModule, boolean> {
  return {
    kitchen: false,
    kitchen_station: false,
    driver: false,
    website: false,
    phone_ai: false,
    whatsapp: false,
  };
}

export function minimumOffered(booked: Booked): boolean {
  return booked.phone_ai || booked.whatsapp;
}

const NOTHING_TOUCHED: Touched = { status: false, boxes: [], fields: [] };

// Vorlage für einen Tag ohne Angefasstes; `listed` sind die Felder, deren Wert aus der Preisliste stammt.
interface Seed {
  readonly values: FormValues;
  readonly status: ContractStatus;
  readonly booked: Booked;
  readonly listed: readonly PriceField[];
}

// Ohne Fassung: aktiv, nur die Basis gebucht, Preise, Satz und Einrichtung aus der Preisliste. Mit Fassung: deren
// Werte und Status; ein nicht gebuchtes Modul trägt den Preis der Preisliste, falls jemand es anhakt.
function seed(day: string, version: ContractVersion | null, list: PriceListTerms | null): Seed {
  const values: Record<FieldId, string> = { ...NO_TEXT, valid_from: day, station_count: '1' };
  if (version === null) {
    for (const field of PRICE_FIELDS) values[field] = listValue(list, field);
    return { values, status: 'active', booked: nothingBooked(), listed: PRICE_FIELDS };
  }
  const { terms } = version;
  values.station_count = String(terms.modules.kitchen_station?.count ?? 1);
  values.commission_rate = inputText(terms.commission_rate_bp);
  values.setup_fee = inputText(terms.setup_fee_cents);
  values.minimum = terms.minimum_cents === null ? '' : inputText(terms.minimum_cents);
  const listed: PriceField[] = [];
  for (const module of MODULES) {
    const booked = terms.modules[module];
    if (booked === null) listed.push(module);
    values[module] = booked === null ? listValue(list, module) : inputText(booked.price_cents);
  }
  const booked = nothingBooked();
  for (const module of OPTIONAL_MODULES) booked[module] = terms.modules[module] !== null;
  return { values, status: terms.status, booked, listed };
}

// Die Fassung, die an einem Tag gilt; vor der ersten die erste.
interface Template {
  readonly version: ContractVersion;
  readonly first: boolean;
}

function templateOn(versions: readonly ContractVersion[], day: string): Template | null {
  const on = versionOn(versions, day);
  if (on !== null) return { version: on, first: false };
  const first = firstVersion(versions);
  return first === null ? null : { version: first, first: true };
}

function templateSource(day: string, template: Template): TemplateSource {
  return {
    kind: template.first ? 'first' : 'version',
    day,
    from: template.version.terms.valid_from,
  };
}

// Woher die Preise für einen Tag stammen: seine Liste, sonst die heutige, sonst keine.
function listOrigin(
  day: string,
  list: PriceListTerms | null,
  todayTerms: PriceListTerms | null,
): RefillSource {
  if (list !== null) return { kind: 'list', from: list.valid_from };
  if (todayTerms === null) return { kind: 'none' };
  return { kind: 'fallback', day, from: todayTerms.valid_from };
}

// Das Formular beim Öffnen: gültig ab heute, aus der heute geltenden Fassung oder, ohne Vertrag, der Preisliste.
export function startForm(
  today: string,
  versions: readonly ContractVersion[],
  list: DayList,
): { readonly form: ContractForm; readonly source: Source } {
  const template = templateOn(versions, today);
  const start = seed(today, template?.version ?? null, list === 'unavailable' ? null : list);
  const form = { ...start, touched: NOTHING_TOUCHED };
  if (template !== null) return { form, source: templateSource(today, template) };
  if (list === 'unavailable') return { form, source: { kind: 'unknown' } };
  return { form, source: list === null ? { kind: 'none' } : listOrigin(today, list, null) };
}

// Unterscheidet sich das Formular vom Stand beim Öffnen? Auch ein Preis zählt, dessen Modul gerade abgewählt ist.
export function differs(form: ContractForm, start: ContractForm): boolean {
  return (
    form.status !== start.status ||
    OPTIONAL_MODULES.some((module) => form.booked[module] !== start.booked[module]) ||
    FIELD_ORDER.some((id) => form.values[id] !== start.values[id])
  );
}

export interface DayChange {
  readonly form: ContractForm;
  // `null`: Die Quelle bleibt, wie sie ist.
  readonly source: Source | null;
  // Eine Ansage, ohne Beträge; `null`: nichts Sichtbares hat sich geändert.
  readonly said: string | null;
}

// Übernimmt aus der Vorlage alles, was niemand angefasst hat; `keepListed`: Werte aus der Preisliste bleiben.
function fillUntouched(form: ContractForm, fill: Seed, keepListed: boolean): ContractForm {
  const values: Record<FieldId, string> = { ...form.values };
  for (const id of FIELD_ORDER) {
    if (id === 'valid_from' || form.touched.fields.includes(id)) continue;
    if (!keepListed || !isListed(fill, id)) values[id] = fill.values[id];
  }
  const booked: Record<OptionalModule, boolean> = { ...form.booked };
  for (const module of OPTIONAL_MODULES) {
    if (!form.touched.boxes.includes(module)) booked[module] = fill.booked[module];
  }
  booked.kitchen_station = booked.kitchen_station && booked.kitchen;
  return { ...form, values, booked, status: form.touched.status ? form.status : fill.status };
}

function isListed(fill: Seed, id: FieldId): boolean {
  return fill.listed.some((field) => field === id);
}

// Ob sich Sichtbares geändert hat, getrennt nach der Herkunft des neuen Werts.
function shownChanged(
  before: ContractForm,
  after: ContractForm,
  fill: Seed,
  fromList: boolean,
): boolean {
  return FIELD_ORDER.some(
    (id) =>
      id !== 'valid_from' &&
      isListed(fill, id) === fromList &&
      isShown(after, id) &&
      before.values[id] !== after.values[id],
  );
}

// Ein anderer Tag: Fassung und Preisliste dieses Tages füllen alles, was niemand angefasst hat. Ist die Preisliste
// nicht ladbar, bleiben Werte aus der Preisliste, wie sie sind. Die Station gibt es nie ohne den Küchenmanager.
export function changeDay(
  form: ContractForm,
  day: string,
  versions: readonly ContractVersion[],
  list: DayList,
  todayTerms: PriceListTerms | null,
): DayChange {
  const template = templateOn(versions, day);
  const unloaded = list === 'unavailable';
  const fill = seed(day, template?.version ?? null, unloaded ? null : (list ?? todayTerms));
  const next = fillUntouched(form, fill, unloaded);
  const source = template === null ? null : templateSource(day, template);
  const statusChanged = next.status !== form.status;
  const byTemplate =
    statusChanged ||
    OPTIONAL_MODULES.some((module) => next.booked[module] !== form.booked[module]) ||
    shownChanged(form, next, fill, false);
  const origin = unloaded ? null : listOrigin(day, list, todayTerms);
  const said = [
    source !== null && byTemplate ? versionSaid(source) : null,
    source !== null && statusChanged ? `Status: ${STATUS_WORDS[next.status]}.` : null,
    origin !== null && shownChanged(form, next, fill, true) ? refillSentence(origin) : null,
    unloaded ? LIST_NOT_LOADED : null,
  ].filter((part) => part !== null);
  return {
    form: next,
    source: source ?? origin,
    said: said.length === 0 ? null : said.join(' '),
  };
}

// Ein neu gefülltes Feld verliert die Meldung zu seinem alten Wert.
export function withoutFilled(
  errors: FieldErrors,
  before: ContractForm,
  after: ContractForm,
): FieldErrors {
  const left: Record<FieldId, string | null> = { ...errors };
  for (const id of FIELD_ORDER) if (before.values[id] !== after.values[id]) left[id] = null;
  return left;
}

function held(touched: Touched, change: Partial<Touched>): Touched {
  const add = <T>(list: readonly T[], more: readonly T[] = []): readonly T[] => [
    ...list,
    ...more.filter((item) => !list.includes(item)),
  ];
  return {
    status: touched.status || change.status === true,
    boxes: add(touched.boxes, change.boxes),
    fields: add(touched.fields, change.fields),
  };
}

const MINIMUM_MODULES: readonly OptionalModule[] = ['phone_ai', 'whatsapp'];

// Kästchen, die eine Eingabe festhält: Sonst verschwände sie mit dem nächsten Tag.
function boxesHeldBy(form: ContractForm, id: FieldId): OptionalModule[] {
  if (id === 'kitchen_station' || id === 'station_count') return ['kitchen_station', 'kitchen'];
  if (id === 'minimum') return MINIMUM_MODULES.filter((module) => form.booked[module]);
  const module = OPTIONAL_MODULES.find((candidate) => candidate === id);
  return module === undefined ? [] : [module];
}

// Eine Eingabe: Das Feld gilt ab jetzt als angefasst.
export function touch(form: ContractForm, id: FieldId, value: string): ContractForm {
  return {
    ...form,
    values: { ...form.values, [id]: value },
    touched: held(form.touched, { fields: [id], boxes: boxesHeldBy(form, id) }),
  };
}

export function withStatus(form: ContractForm, status: ContractStatus): ContractForm {
  return { ...form, status, touched: held(form.touched, { status: true }) };
}

function shownWord(module: OptionalModule, on: boolean): string {
  const name = MODULE_NAMES[module];
  if (module === 'kitchen_station') {
    return on
      ? `Preis und Anzahl für ${name} eingeben.`
      : `Preis und Anzahl für ${name} entfallen.`;
  }
  return on ? `Preis für ${name} eingeben.` : `Preis für ${name} entfällt.`;
}

// Hakt ein Modul an oder ab. `said` nennt knapp, welche Felder kommen oder gehen; den Zustand des Kästchens liest der
// Vorleser selbst. Die Station gibt es nur mit dem Küchenmanager.
export function toggle(
  form: ContractForm,
  module: OptionalModule,
): { readonly form: ContractForm; readonly said: string | null } {
  if (module === 'kitchen_station' && !form.booked.kitchen) return { form, said: null };
  const on = !form.booked[module];
  const booked: Record<OptionalModule, boolean> = { ...form.booked, [module]: on };
  const said = [shownWord(module, on)];
  // Die Station anzuhaken hält auch den Küchenmanager fest; fällt sie mit ihm weg, gelten beide als umgestellt.
  const boxes: OptionalModule[] = [module];
  if (module === 'kitchen_station' && on) boxes.push('kitchen');
  if (module === 'kitchen' && !on && form.booked.kitchen_station) {
    booked.kitchen_station = false;
    boxes.push('kitchen_station');
    said.push(
      `${MODULE_NAMES.kitchen_station} entfernt, weil ${MODULE_NAMES.kitchen} nicht gebucht ist.`,
    );
  }
  const before = minimumOffered(form.booked);
  const after = minimumOffered(booked);
  if (!before && after) said.push('Mindestbetrag eintragen, falls es einen gibt.');
  if (before && !after) said.push('Mindestbetrag entfällt.');
  return {
    form: { ...form, booked, touched: held(form.touched, { boxes }) },
    said: said.join(' '),
  };
}

function isShown(form: ContractForm, id: FieldId): boolean {
  if (id === 'station_count') return form.booked.kitchen_station;
  if (id === 'minimum') return minimumOffered(form.booked);
  if (id === 'valid_from' || id === 'base' || id === 'commission_rate' || id === 'setup_fee') {
    return true;
  }
  return form.booked[id];
}

const COUNT_TEXT = /^\d{1,2}$/;

function countOf(text: string): number | null {
  const trimmed = text.trim();
  if (!COUNT_TEXT.test(trimmed)) return null;
  const count = Number(trimmed);
  return count >= 1 && count <= CONTRACT_MAX_KITCHEN_STATIONS ? count : null;
}

export type ReadForm =
  | { readonly ok: true; readonly body: OperatorAppendContractBody }
  | { readonly ok: false; readonly errors: FieldErrors };

// Geprüft und gesendet werden nur sichtbare Felder. Ein Fehler ohne Feld (der Auftrag besteht das Schema trotzdem
// nicht) kommt als `ok: false` ohne Feldfehler zurück.
export function readContractForm(
  form: ContractForm,
  tenantId: string,
  expectedVersionNo: number | null,
): ReadForm {
  const { values } = form;
  const errors: Record<FieldId, string | null> = { ...NO_ERRORS };
  const cents: Partial<Record<PriceListModule | 'setup_fee', number>> = {};

  if (!ContractDateSchema.safeParse(values.valid_from).success) errors.valid_from = DATE_INVALID;
  for (const id of MONEY_FIELDS) {
    if (!isShown(form, id)) continue;
    const parsed = parseEuroToCents(values[id]);
    if (parsed === null) errors[id] = MONEY_INVALID;
    else cents[id] = parsed;
  }
  const rate = parsePercentToBasisPoints(values.commission_rate);
  if (rate === null) errors.commission_rate = RATE_INVALID;
  const count = isShown(form, 'station_count') ? countOf(values.station_count) : null;
  if (isShown(form, 'station_count') && count === null) errors.station_count = COUNT_INVALID;
  let minimum: number | null = null;
  if (isShown(form, 'minimum') && values.minimum.trim() !== '') {
    minimum = parseEuroToCents(values.minimum);
    if (minimum === null) errors.minimum = MONEY_INVALID;
    else if (minimum === 0) errors.minimum = MINIMUM_ZERO;
  }
  if (FIELD_ORDER.some((id) => errors[id] !== null)) return { ok: false, errors };

  const priced = (module: OptionalModule) =>
    form.booked[module] ? { price_cents: cents[module] } : null;
  const parsed = OperatorAppendContractBodySchema.safeParse({
    tenant_id: tenantId,
    expected_version_no: expectedVersionNo,
    terms: {
      valid_from: values.valid_from,
      status: form.status,
      commission_rate_bp: rate,
      setup_fee_cents: cents.setup_fee,
      minimum_cents: minimum,
      modules: {
        base: { price_cents: cents.base },
        kitchen: priced('kitchen'),
        kitchen_station: form.booked.kitchen_station
          ? { price_cents: cents.kitchen_station, count }
          : null,
        driver: priced('driver'),
        website: priced('website'),
        phone_ai: priced('phone_ai'),
        whatsapp: priced('whatsapp'),
      },
    },
  });
  return parsed.success ? { ok: true, body: parsed.data } : { ok: false, errors: NO_ERRORS };
}

// Hinweise am Datum: rückwirkend, ob an diesem Tag schon eine Fassung beginnt, die die neue ersetzt, und bis wann die
// neue gilt, weil danach eine weitere beginnt. Eine Kündigung gilt für immer: Dort steht, was mit gekündigt werden muss.
export function dateHints(
  day: string,
  today: string,
  versions: readonly ContractVersion[],
  status: ContractStatus,
): string[] {
  if (!ContractDateSchema.safeParse(day).success) return [];
  const hints: string[] = [];
  if (day < today) hints.push(PAST_DAY);
  if (versions.some((version) => version.terms.valid_from === day)) {
    hints.push(`Ab ${formatDay(day)} gibt es schon eine Fassung. Die neue ersetzt sie.`);
  }
  if (status === 'cancelled') {
    const later = livingAfter(versions, day);
    if (later.length > 0) hints.push(laterCancelHint(later));
    return hints;
  }
  const next = nextAfter(versions, day);
  if (next !== null) {
    hints.push(
      `Gilt nur, bis die Fassung ab ${formatDay(next.terms.valid_from)} beginnt. Diese bleibt unverändert.`,
    );
  }
  return hints;
}
